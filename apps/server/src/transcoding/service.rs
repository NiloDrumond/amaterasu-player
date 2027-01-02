use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;

use tokio::sync::{Mutex, Semaphore};

#[cfg(test)]
use crate::transcoding::cache::{cache_key, metadata_fingerprint};
use crate::transcoding::cache::{cache_path, encoded_key, TrackTags};
#[cfg(test)]
use crate::transcoding::encoder::EncodeFuture;
use crate::transcoding::encoder::{EncodeRequest, Encoder};
use crate::transcoding::profile::TranscodeProfile;

/// Bounds how long a single ffmpeg invocation may run before it's treated as
/// hung and killed. Generous even for a long track on weak hardware — a
/// 30-minute FLAC still finishes in roughly 3 minutes at a conservative 10x
/// realtime — while bounding how long a stalled network mount or
/// pathological input can hold a semaphore permit and a per-key mutex.
/// Without this, one hang on a 2-core box (the concurrency floor on the
/// stated arm64 target) can wedge all transcoding until the process is
/// restarted, with nothing in the logs to say why.
const ENCODE_TIMEOUT: Duration = Duration::from_secs(10 * 60);

/// Disambiguates `.part` files across encode attempts for the same key. A
/// cancelled request (axum drops the handler future on client disconnect)
/// can leave a straggling writer for one attempt while a retry starts
/// another; giving every attempt its own temp name means the straggler can
/// only ever corrupt its own abandoned file, never the one that gets renamed
/// into place. Combined with the pid, this also keeps two server processes
/// sharing a cache root from colliding.
static ATTEMPT_COUNTER: AtomicU64 = AtomicU64::new(0);

pub struct TranscodeService {
    root: PathBuf,
    /// Where album covers live (`TrackTags::cover` names a file in it).
    covers_dir: PathBuf,
    encoder: Arc<dyn Encoder>,
    /// Bounds how many ffmpeg processes exist at once. The RAM ceiling for the
    /// whole subsystem is roughly this times ~80MB.
    permits: Arc<Semaphore>,
    /// One lock per cache key, so an album download runs one encode per track
    /// rather than one per concurrent request.
    inflight: StdMutex<HashMap<String, Arc<Mutex<()>>>>,
    /// [`ENCODE_TIMEOUT`] in production; overridable in tests so the timeout
    /// path doesn't require an actual 10-minute wait to exercise.
    encode_timeout: Duration,
}

impl TranscodeService {
    pub fn new(
        root: PathBuf,
        covers_dir: PathBuf,
        encoder: Arc<dyn Encoder>,
        concurrency: usize,
    ) -> Self {
        Self {
            root,
            covers_dir,
            encoder,
            permits: Arc::new(Semaphore::new(concurrency.max(1))),
            inflight: StdMutex::new(HashMap::new()),
            encode_timeout: ENCODE_TIMEOUT,
        }
    }

    #[cfg(test)]
    fn with_encode_timeout(mut self, timeout: Duration) -> Self {
        self.encode_timeout = timeout;
        self
    }

    /// Returns a path on disk holding `src` rendered in `profile`.
    ///
    /// For `Original` this is `src` itself, so the passthrough path costs
    /// nothing. Otherwise the cache is consulted, and on a miss exactly one
    /// caller encodes while the others wait.
    pub async fn ensure(
        &self,
        src: &Path,
        audio_hash: &[u8],
        tags: &TrackTags,
        profile: TranscodeProfile,
    ) -> anyhow::Result<PathBuf> {
        if profile.is_passthrough() {
            return Ok(src.to_path_buf());
        }

        if !tokio::fs::try_exists(src).await.unwrap_or(false) {
            anyhow::bail!("source file not found: {}", src.display());
        }

        let key = encoded_key(audio_hash, tags, profile);
        let dst = cache_path(&self.root, &key, profile);

        if tokio::fs::try_exists(&dst).await.unwrap_or(false) {
            touch(&dst).await;
            return Ok(dst);
        }

        let lock = self.lock_for(&key);
        let _guard = lock.lock().await;

        // Another caller may have finished while we waited for the lock.
        if tokio::fs::try_exists(&dst).await.unwrap_or(false) {
            touch(&dst).await;
            drop(_guard);
            self.release(&key, &lock);
            return Ok(dst);
        }

        let result = self.encode_to(src, &dst, tags, profile).await;
        drop(_guard);
        self.release(&key, &lock);
        result.map(|_| dst)
    }

    async fn encode_to(
        &self,
        src: &Path,
        dst: &Path,
        tags: &TrackTags,
        profile: TranscodeProfile,
    ) -> anyhow::Result<()> {
        if let Some(parent) = dst.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }

        let _permit = self.permits.acquire().await?;

        // Encode to a sibling temp file and rename, so a crashed or killed
        // ffmpeg can never leave a truncated file at the published path — a
        // reader would happily serve it as a complete track. The name is
        // unique per attempt (pid + a process-local counter), not just per
        // key: if this future is dropped mid-encode (client disconnect) and
        // a retry follows, the orphaned writer and the retry must never
        // share a path, or the retry's rename could publish bytes interleaved
        // with the straggler's.
        let ext = dst.extension().and_then(|e| e.to_str()).unwrap_or("tmp");
        let attempt = ATTEMPT_COUNTER.fetch_add(1, Ordering::Relaxed);
        let tmp = dst.with_extension(format!("{ext}.{}.{attempt}.part", std::process::id()));

        // A cover the album names but that is gone from disk falls back to
        // the source's own picture rather than failing the encode.
        let cover = match &tags.cover {
            Some(name) => {
                let path = self.covers_dir.join(name);
                tokio::fs::try_exists(&path)
                    .await
                    .unwrap_or(false)
                    .then_some(path)
            }
            None => None,
        };
        let request = EncodeRequest {
            src: src.to_path_buf(),
            dst: tmp.clone(),
            profile,
            tags: tags.clone(),
            cover,
        };

        match tokio::time::timeout(self.encode_timeout, self.encoder.encode(&request)).await {
            Ok(Ok(())) => {
                tokio::fs::rename(&tmp, dst).await?;
                Ok(())
            }
            Ok(Err(e)) => {
                let _ = tokio::fs::remove_file(&tmp).await;
                Err(e)
            }
            Err(_) => {
                // The timeout drops the encoder's future; `kill_on_drop(true)`
                // on the underlying `Command` (encoder.rs) means that also
                // kills the child process, so nothing is left running.
                let _ = tokio::fs::remove_file(&tmp).await;
                tracing::warn!(
                    src = %src.display(),
                    dst = %dst.display(),
                    timeout = ?self.encode_timeout,
                    "ffmpeg timed out; killing the child and discarding the partial encode"
                );
                anyhow::bail!("ffmpeg timed out after {:?}", self.encode_timeout)
            }
        }
    }

    fn lock_for(&self, key: &str) -> Arc<Mutex<()>> {
        let mut map = self.inflight.lock().expect("inflight map poisoned");
        map.entry(key.to_string())
            .or_insert_with(|| Arc::new(Mutex::new(())))
            .clone()
    }

    /// Drops the per-key lock once we hold the only remaining reference, so the
    /// map stays proportional to in-flight work rather than to library size.
    ///
    /// Takes the caller's own `Arc` rather than trusting the caller to keep it
    /// alive: gating on `Arc::ptr_eq` as well as the strong count means the
    /// "2 = the map's reference plus mine" arithmetic is enforced by the type
    /// signature, not by a convention that a future refactor (an early
    /// `drop(lock)`, a `Drop` guard, a helper that forgets to thread the Arc
    /// through) could silently break into `<= 1` semantics — which would
    /// reclaim an entry a waiter still needs and let two encoders run
    /// concurrently on the same key. The `ptr_eq` also means this can only
    /// ever remove the lock it was handed, never a different one a later
    /// caller installed under the same key.
    fn release(&self, key: &str, mine: &Arc<Mutex<()>>) {
        let mut map = self.inflight.lock().expect("inflight map poisoned");
        if let Some(existing) = map.get(key) {
            if Arc::ptr_eq(existing, mine) && Arc::strong_count(existing) <= 2 {
                map.remove(key);
            }
        }
    }

    pub fn inflight_len(&self) -> usize {
        self.inflight.lock().expect("inflight map poisoned").len()
    }

    pub fn root(&self) -> &Path {
        &self.root
    }
}

/// Bumps mtime so the eviction sweep can treat it as a recency signal; atime is
/// unreliable because most filesystems mount with `noatime`.
async fn touch(path: &Path) {
    let now = std::time::SystemTime::now();
    let path = path.to_path_buf();
    let _ = tokio::task::spawn_blocking(move || {
        let _ = filetime_set(&path, now);
    })
    .await;
}

fn filetime_set(path: &Path, when: std::time::SystemTime) -> std::io::Result<()> {
    let file = std::fs::OpenOptions::new().append(true).open(path)?;
    file.set_modified(when)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    /// Records how many encodes were requested and writes a stub output file.
    struct CountingEncoder {
        calls: Arc<AtomicUsize>,
        delay_ms: u64,
    }

    impl Encoder for CountingEncoder {
        fn encode<'a>(&'a self, req: &'a EncodeRequest) -> EncodeFuture<'a> {
            let calls = self.calls.clone();
            let delay = self.delay_ms;
            Box::pin(async move {
                calls.fetch_add(1, Ordering::SeqCst);
                if delay > 0 {
                    tokio::time::sleep(std::time::Duration::from_millis(delay)).await;
                }
                tokio::fs::write(&req.dst, b"encoded").await?;
                Ok(())
            })
        }
    }

    /// Writes a few bytes to the temp path before failing, the way a real
    /// ffmpeg that dies partway through would leave a truncated `.part`
    /// behind. Exercises the cleanup path, not just the error return.
    struct FailingEncoder;

    impl Encoder for FailingEncoder {
        fn encode<'a>(&'a self, req: &'a EncodeRequest) -> EncodeFuture<'a> {
            Box::pin(async move {
                tokio::fs::write(&req.dst, b"partial").await?;
                anyhow::bail!("encoder exploded")
            })
        }
    }

    /// Sleeps past the caller's timeout for a request tagged `"hang"`, and
    /// finishes instantly otherwise — lets one service exercise both a
    /// timed-out encode and a normal one, so a test can prove a stuck permit
    /// isn't left behind by the first.
    struct HangingEncoder {
        delay: std::time::Duration,
    }

    impl Encoder for HangingEncoder {
        fn encode<'a>(&'a self, req: &'a EncodeRequest) -> EncodeFuture<'a> {
            let delay = self.delay;
            let hang = req.tags.title.as_deref() == Some("hang");
            Box::pin(async move {
                if hang {
                    tokio::time::sleep(delay).await;
                }
                tokio::fs::write(&req.dst, b"encoded").await?;
                Ok(())
            })
        }
    }

    fn service_with(
        root: &std::path::Path,
        calls: Arc<AtomicUsize>,
        delay_ms: u64,
    ) -> TranscodeService {
        TranscodeService::new(
            root.to_path_buf(),
            root.join("covers"),
            Arc::new(CountingEncoder { calls, delay_ms }),
            2,
        )
    }

    #[tokio::test]
    async fn original_profile_returns_the_source_untouched() {
        let dir = tempfile::tempdir().unwrap();
        let calls = Arc::new(AtomicUsize::new(0));
        let svc = service_with(dir.path(), calls.clone(), 0);

        let src = dir.path().join("song.flac");
        tokio::fs::write(&src, b"flac").await.unwrap();

        let out = svc
            .ensure(
                &src,
                &[1, 2, 3],
                &TrackTags::default(),
                TranscodeProfile::Original,
            )
            .await
            .unwrap();

        assert_eq!(out, src);
        assert_eq!(calls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn first_request_encodes_and_writes_into_the_cache() {
        let dir = tempfile::tempdir().unwrap();
        let calls = Arc::new(AtomicUsize::new(0));
        let svc = service_with(dir.path(), calls.clone(), 0);

        let src = dir.path().join("song.flac");
        tokio::fs::write(&src, b"flac").await.unwrap();

        let out = svc
            .ensure(
                &src,
                &[1, 2, 3],
                &TrackTags::default(),
                TranscodeProfile::Mp3_320,
            )
            .await
            .unwrap();

        assert!(out.exists());
        assert!(out.starts_with(dir.path()));
        assert_eq!(out.extension().unwrap(), "mp3");
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn second_request_is_served_from_cache_without_re_encoding() {
        let dir = tempfile::tempdir().unwrap();
        let calls = Arc::new(AtomicUsize::new(0));
        let svc = service_with(dir.path(), calls.clone(), 0);

        let src = dir.path().join("song.flac");
        tokio::fs::write(&src, b"flac").await.unwrap();

        let first = svc
            .ensure(&src, &[1], &TrackTags::default(), TranscodeProfile::Mp3_320)
            .await
            .unwrap();
        let second = svc
            .ensure(&src, &[1], &TrackTags::default(), TranscodeProfile::Mp3_320)
            .await
            .unwrap();

        assert_eq!(first, second);
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    // Multi-threaded so the 8 spawned tasks can genuinely run in parallel
    // across OS threads, exercising the `StdMutex`-guarded inflight map under
    // real contention rather than single-thread cooperative interleaving.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn concurrent_requests_for_one_key_encode_exactly_once() {
        let dir = tempfile::tempdir().unwrap();
        let calls = Arc::new(AtomicUsize::new(0));
        // A delay guarantees the callers overlap.
        let svc = Arc::new(service_with(dir.path(), calls.clone(), 50));

        let src = dir.path().join("song.flac");
        tokio::fs::write(&src, b"flac").await.unwrap();

        let mut handles = Vec::new();
        for _ in 0..8 {
            let svc = svc.clone();
            let src = src.clone();
            handles.push(tokio::spawn(async move {
                svc.ensure(&src, &[7], &TrackTags::default(), TranscodeProfile::Mp3_320)
                    .await
            }));
        }
        for h in handles {
            h.await.unwrap().unwrap();
        }

        assert_eq!(calls.load(Ordering::SeqCst), 1, "single-flight violated");
    }

    #[tokio::test]
    async fn different_profiles_are_encoded_separately() {
        let dir = tempfile::tempdir().unwrap();
        let calls = Arc::new(AtomicUsize::new(0));
        let svc = service_with(dir.path(), calls.clone(), 0);

        let src = dir.path().join("song.flac");
        tokio::fs::write(&src, b"flac").await.unwrap();

        let a = svc
            .ensure(&src, &[1], &TrackTags::default(), TranscodeProfile::Mp3_320)
            .await
            .unwrap();
        let b = svc
            .ensure(
                &src,
                &[1],
                &TrackTags::default(),
                TranscodeProfile::Opus_128,
            )
            .await
            .unwrap();

        assert_ne!(a, b);
        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn changed_tags_produce_a_new_cache_entry() {
        let dir = tempfile::tempdir().unwrap();
        let calls = Arc::new(AtomicUsize::new(0));
        let svc = service_with(dir.path(), calls.clone(), 0);

        let src = dir.path().join("song.flac");
        tokio::fs::write(&src, b"flac").await.unwrap();

        let before = TrackTags {
            title: Some("Old".into()),
            ..Default::default()
        };
        let after = TrackTags {
            title: Some("New".into()),
            ..Default::default()
        };

        let a = svc
            .ensure(&src, &[1], &before, TranscodeProfile::Mp3_320)
            .await
            .unwrap();
        let b = svc
            .ensure(&src, &[1], &after, TranscodeProfile::Mp3_320)
            .await
            .unwrap();

        assert_ne!(a, b, "metadata edit must invalidate the cached entry");
        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn a_failed_encode_leaves_no_partial_file_behind() {
        let dir = tempfile::tempdir().unwrap();
        let svc = TranscodeService::new(
            dir.path().to_path_buf(),
            dir.path().join("covers"),
            Arc::new(FailingEncoder),
            2,
        );

        let src = dir.path().join("song.flac");
        tokio::fs::write(&src, b"flac").await.unwrap();

        let result = svc
            .ensure(&src, &[1], &TrackTags::default(), TranscodeProfile::Mp3_320)
            .await;
        assert!(result.is_err());

        let key = cache_key(
            &[1],
            &metadata_fingerprint(&TrackTags::default()),
            TranscodeProfile::Mp3_320,
        );
        let expected = cache_path(dir.path(), &key, TranscodeProfile::Mp3_320);
        assert!(
            !expected.exists(),
            "a failed encode must not publish an entry"
        );

        // The FailingEncoder did write a partial file to its temp path — this
        // is the actual regression check for atomic publication: a failure
        // must never leave a `.part` sitting in the shard directory either.
        let shard = expected.parent().unwrap();
        let leftovers: Vec<_> = std::fs::read_dir(shard)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.path().extension().is_some_and(|ext| ext == "part"))
            .collect();
        assert!(
            leftovers.is_empty(),
            "a failed encode must not leave a .part file behind, found {leftovers:?}"
        );
    }

    #[tokio::test]
    async fn a_hung_encode_times_out_leaves_no_part_file_and_releases_its_permit() {
        let dir = tempfile::tempdir().unwrap();
        // Concurrency 1 makes a leaked permit observable: if `encode_to`
        // didn't release it after the timeout, the second `ensure` below
        // would wait forever for a permit that never comes back.
        let svc = TranscodeService::new(
            dir.path().to_path_buf(),
            dir.path().join("covers"),
            Arc::new(HangingEncoder {
                delay: std::time::Duration::from_secs(60),
            }),
            1,
        )
        .with_encode_timeout(std::time::Duration::from_millis(50));

        let src = dir.path().join("song.flac");
        tokio::fs::write(&src, b"flac").await.unwrap();

        let hang_tags = TrackTags {
            title: Some("hang".into()),
            ..Default::default()
        };
        let result = svc
            .ensure(&src, &[1], &hang_tags, TranscodeProfile::Mp3_320)
            .await;
        let err = result.expect_err("a hung encode must be treated as a failure");
        assert!(
            err.to_string().contains("timed out"),
            "unexpected error: {err}"
        );

        // No `.part` file left behind in the shard directory.
        let key = cache_key(
            &[1],
            &metadata_fingerprint(&hang_tags),
            TranscodeProfile::Mp3_320,
        );
        let expected = cache_path(dir.path(), &key, TranscodeProfile::Mp3_320);
        if let Some(shard) = expected.parent().filter(|p| p.exists()) {
            let leftovers: Vec<_> = std::fs::read_dir(shard)
                .unwrap()
                .filter_map(|e| e.ok())
                .filter(|e| e.path().extension().is_some_and(|ext| ext == "part"))
                .collect();
            assert!(
                leftovers.is_empty(),
                "a timed-out encode must not leave a .part file behind, found {leftovers:?}"
            );
        }

        // The permit must have come back: a second `ensure`, for a different
        // key so it can't be served from cache, must complete rather than
        // wait forever. Wrapping it in its own short timeout turns a stuck
        // permit into a fast test failure instead of an actual hang.
        let second = tokio::time::timeout(
            std::time::Duration::from_secs(2),
            svc.ensure(&src, &[2], &TrackTags::default(), TranscodeProfile::Mp3_320),
        )
        .await;
        assert!(
            second.is_ok(),
            "permit was not released after the encode timed out"
        );
        assert!(second.unwrap().is_ok());
    }

    /// Remembers the cover each encode was handed.
    struct CoverRecorder {
        seen: Arc<StdMutex<Vec<Option<PathBuf>>>>,
    }

    impl Encoder for CoverRecorder {
        fn encode<'a>(&'a self, req: &'a EncodeRequest) -> EncodeFuture<'a> {
            self.seen.lock().unwrap().push(req.cover.clone());
            Box::pin(async move {
                tokio::fs::write(&req.dst, b"encoded").await?;
                Ok(())
            })
        }
    }

    #[tokio::test]
    async fn the_encoder_gets_the_album_cover_from_the_covers_folder() {
        let dir = tempfile::tempdir().unwrap();
        let covers = dir.path().join("covers");
        std::fs::create_dir_all(&covers).unwrap();
        std::fs::write(covers.join("abc.jpg"), b"jpeg").unwrap();
        let seen = Arc::new(StdMutex::new(Vec::new()));
        let svc = TranscodeService::new(
            dir.path().join("cache"),
            covers.clone(),
            Arc::new(CoverRecorder { seen: seen.clone() }),
            1,
        );
        let src = dir.path().join("song.flac");
        tokio::fs::write(&src, b"flac").await.unwrap();

        let with_cover = TrackTags {
            cover: Some("abc.jpg".into()),
            ..Default::default()
        };
        let gone_cover = TrackTags {
            cover: Some("gone.jpg".into()),
            ..Default::default()
        };
        for tags in [&with_cover, &gone_cover, &TrackTags::default()] {
            svc.ensure(&src, &[1], tags, TranscodeProfile::Mp3_320)
                .await
                .unwrap();
        }

        assert_eq!(
            *seen.lock().unwrap(),
            [Some(covers.join("abc.jpg")), None, None]
        );
    }

    #[tokio::test]
    async fn missing_source_file_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        let calls = Arc::new(AtomicUsize::new(0));
        let svc = service_with(dir.path(), calls, 0);

        let result = svc
            .ensure(
                &dir.path().join("nope.flac"),
                &[1],
                &TrackTags::default(),
                TranscodeProfile::Mp3_320,
            )
            .await;

        assert!(result.is_err());
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn inflight_map_does_not_grow_without_bound() {
        let dir = tempfile::tempdir().unwrap();
        let calls = Arc::new(AtomicUsize::new(0));
        let svc = service_with(dir.path(), calls, 0);

        let src = dir.path().join("song.flac");
        tokio::fs::write(&src, b"flac").await.unwrap();

        for i in 0..5u8 {
            svc.ensure(&src, &[i], &TrackTags::default(), TranscodeProfile::Mp3_320)
                .await
                .unwrap();
        }

        assert_eq!(svc.inflight_len(), 0, "per-key locks must be reclaimed");
    }
}
