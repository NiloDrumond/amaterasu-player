use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

#[derive(Debug, Clone)]
pub struct CacheEntry {
    pub path: PathBuf,
    pub size: u64,
    pub modified: SystemTime,
}

/// A `.part` file older than this is an orphan, not a live encode.
///
/// Every real transcode finishes in seconds to at most a minute or two even
/// for a long album track, so six hours can never race a live encode. It is
/// still short enough that an orphan left by a cancelled request (client
/// disconnect skips or aborts a download mid-encode, so the error-cleanup
/// path in `TranscodeService::encode_to` never runs) does not survive more
/// than about a day of sweeps before being reclaimed.
pub const STALE_PART_THRESHOLD: Duration = Duration::from_secs(6 * 60 * 60);

/// Walks the one-level-deep shard layout written by `cache_path`.
///
/// `.part` files are in-progress encodes: counting them would let a large
/// in-flight transcode trigger eviction, and deleting them would corrupt a
/// download in progress.
pub fn collect_entries(root: &Path) -> std::io::Result<Vec<CacheEntry>> {
    let mut entries = Vec::new();

    let shards = match std::fs::read_dir(root) {
        Ok(rd) => rd,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(entries),
        Err(e) => return Err(e),
    };

    for shard in shards.flatten() {
        if !shard.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            continue;
        }
        let files = match std::fs::read_dir(shard.path()) {
            Ok(rd) => rd,
            Err(_) => continue,
        };
        for file in files.flatten() {
            let path = file.path();
            if path.extension().and_then(|e| e.to_str()) == Some("part") {
                continue;
            }
            let Ok(meta) = file.metadata() else { continue };
            if !meta.is_file() {
                continue;
            }
            entries.push(CacheEntry {
                path,
                size: meta.len(),
                modified: meta.modified().unwrap_or(SystemTime::UNIX_EPOCH),
            });
        }
    }

    Ok(entries)
}

/// Oldest-first until the total fits under `max_bytes`.
pub fn select_for_eviction(mut entries: Vec<CacheEntry>, max_bytes: u64) -> Vec<PathBuf> {
    let total: u64 = entries.iter().map(|e| e.size).sum();
    if total <= max_bytes {
        return Vec::new();
    }

    entries.sort_by_key(|e| e.modified);

    let mut remaining = total;
    let mut victims = Vec::new();
    for entry in entries {
        if remaining <= max_bytes {
            break;
        }
        remaining = remaining.saturating_sub(entry.size);
        victims.push(entry.path);
    }
    victims
}

/// Returns the number of bytes actually reclaimed.
pub fn sweep(root: &Path, max_bytes: u64) -> std::io::Result<u64> {
    let entries = collect_entries(root)?;
    let sizes: std::collections::HashMap<PathBuf, u64> =
        entries.iter().map(|e| (e.path.clone(), e.size)).collect();

    let mut freed = 0;
    for victim in select_for_eviction(entries, max_bytes) {
        match std::fs::remove_file(&victim) {
            Ok(()) => freed += sizes.get(&victim).copied().unwrap_or(0),
            Err(e) => tracing::warn!("Failed to evict {}: {e}", victim.display()),
        }
    }
    Ok(freed)
}

/// Deletes `*.part` files whose mtime is older than [`STALE_PART_THRESHOLD`],
/// reclaiming orphans left by cancelled requests (see the constant's doc for
/// why the threshold is safe). Returns the number of bytes reclaimed.
///
/// This walks the same shard layout as `collect_entries` but inverts its
/// filter: `collect_entries` only ever looks at non-`.part` files, and this
/// function only ever looks at `.part` files, so the two sweeps can never
/// touch the same file.
pub fn sweep_stale_parts(root: &Path) -> std::io::Result<u64> {
    let now = SystemTime::now();
    let mut freed = 0u64;

    let shards = match std::fs::read_dir(root) {
        Ok(rd) => rd,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(freed),
        Err(e) => return Err(e),
    };

    for shard in shards.flatten() {
        if !shard.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            continue;
        }
        let files = match std::fs::read_dir(shard.path()) {
            Ok(rd) => rd,
            Err(_) => continue,
        };
        for file in files.flatten() {
            let path = file.path();
            if path.extension().and_then(|e| e.to_str()) != Some("part") {
                continue;
            }
            let Ok(meta) = file.metadata() else { continue };
            if !meta.is_file() {
                continue;
            }
            let age = meta
                .modified()
                .ok()
                .and_then(|m| now.duration_since(m).ok())
                .unwrap_or(Duration::ZERO);
            if age < STALE_PART_THRESHOLD {
                continue;
            }
            match std::fs::remove_file(&path) {
                Ok(()) => freed += meta.len(),
                Err(e) => tracing::warn!("Failed to remove stale part {}: {e}", path.display()),
            }
        }
    }

    Ok(freed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, SystemTime};

    fn entry(name: &str, size: u64, age_secs: u64) -> CacheEntry {
        CacheEntry {
            path: PathBuf::from(name),
            size,
            modified: SystemTime::UNIX_EPOCH + Duration::from_secs(1_000_000 - age_secs),
        }
    }

    #[test]
    fn nothing_is_evicted_when_under_the_cap() {
        let entries = vec![entry("a", 100, 10), entry("b", 100, 20)];
        assert!(select_for_eviction(entries, 1000).is_empty());
    }

    #[test]
    fn nothing_is_evicted_when_exactly_at_the_cap() {
        let entries = vec![entry("a", 500, 10), entry("b", 500, 20)];
        assert!(select_for_eviction(entries, 1000).is_empty());
    }

    #[test]
    fn oldest_entries_are_evicted_first() {
        let entries = vec![
            entry("new", 400, 1),
            entry("old", 400, 100),
            entry("middle", 400, 50),
        ];
        // 1200 total, cap 800 => must free >= 400 => drop the oldest.
        let victims = select_for_eviction(entries, 800);
        assert_eq!(victims, vec![PathBuf::from("old")]);
    }

    #[test]
    fn evicts_as_many_as_needed_to_get_under_the_cap() {
        let entries = vec![
            entry("a", 400, 100),
            entry("b", 400, 90),
            entry("c", 400, 1),
        ];
        let victims = select_for_eviction(entries, 400);
        assert_eq!(victims, vec![PathBuf::from("a"), PathBuf::from("b")]);
    }

    #[test]
    fn a_zero_cap_evicts_everything() {
        let entries = vec![entry("a", 1, 5), entry("b", 1, 1)];
        assert_eq!(select_for_eviction(entries, 0).len(), 2);
    }

    #[tokio::test]
    async fn collect_entries_walks_shard_directories() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("ab")).unwrap();
        std::fs::create_dir_all(dir.path().join("cd")).unwrap();
        std::fs::write(dir.path().join("ab/one.mp3"), vec![0u8; 10]).unwrap();
        std::fs::write(dir.path().join("cd/two.opus"), vec![0u8; 20]).unwrap();

        let mut entries = collect_entries(dir.path()).unwrap();
        entries.sort_by_key(|e| e.size);

        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].size, 10);
        assert_eq!(entries[1].size, 20);
    }

    #[tokio::test]
    async fn collect_entries_ignores_partial_files() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("ab")).unwrap();
        std::fs::write(dir.path().join("ab/done.mp3"), vec![0u8; 10]).unwrap();
        std::fs::write(dir.path().join("ab/busy.mp3.part"), vec![0u8; 999]).unwrap();

        let entries = collect_entries(dir.path()).unwrap();
        assert_eq!(
            entries.len(),
            1,
            "in-progress encodes must not be counted or evicted"
        );
    }

    #[tokio::test]
    async fn sweep_deletes_until_under_cap_and_reports_bytes_freed() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("ab")).unwrap();
        let old = dir.path().join("ab/old.mp3");
        let new = dir.path().join("ab/new.mp3");
        std::fs::write(&old, vec![0u8; 100]).unwrap();
        std::fs::write(&new, vec![0u8; 100]).unwrap();

        // Make `old` genuinely older.
        let past = SystemTime::now() - Duration::from_secs(3600);
        std::fs::OpenOptions::new()
            .append(true)
            .open(&old)
            .unwrap()
            .set_modified(past)
            .unwrap();

        let freed = sweep(dir.path(), 150).unwrap();

        assert_eq!(freed, 100);
        assert!(!old.exists());
        assert!(new.exists());
    }

    #[tokio::test]
    async fn sweep_on_a_missing_directory_is_not_an_error() {
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("does-not-exist");
        assert_eq!(sweep(&missing, 100).unwrap(), 0);
    }

    #[tokio::test]
    async fn stale_part_file_is_deleted() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("ab")).unwrap();
        let stale = dir.path().join("ab/song.mp3.12345.0.part");
        std::fs::write(&stale, vec![0u8; 50]).unwrap();

        let past = SystemTime::now() - (STALE_PART_THRESHOLD + Duration::from_secs(60));
        std::fs::OpenOptions::new()
            .append(true)
            .open(&stale)
            .unwrap()
            .set_modified(past)
            .unwrap();

        let freed = sweep_stale_parts(dir.path()).unwrap();

        assert_eq!(freed, 50);
        assert!(!stale.exists());
    }

    #[tokio::test]
    async fn fresh_part_file_is_not_deleted() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("ab")).unwrap();
        let fresh = dir.path().join("ab/song.mp3.12345.0.part");
        std::fs::write(&fresh, vec![0u8; 50]).unwrap();
        // Freshly written: mtime is "now", well under the threshold.

        let freed = sweep_stale_parts(dir.path()).unwrap();

        assert_eq!(freed, 0);
        assert!(
            fresh.exists(),
            "an in-progress encode must never be deleted"
        );
    }

    #[tokio::test]
    async fn regular_cache_file_is_never_touched_by_the_stale_part_sweep() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("ab")).unwrap();
        let cached = dir.path().join("ab/song.mp3");
        std::fs::write(&cached, vec![0u8; 50]).unwrap();

        // Even if it is very old, it must not be touched by the .part sweep —
        // that is the size-based `sweep`'s job, not this one's.
        let ancient = SystemTime::now() - Duration::from_secs(60 * 60 * 24 * 365);
        std::fs::OpenOptions::new()
            .append(true)
            .open(&cached)
            .unwrap()
            .set_modified(ancient)
            .unwrap();

        let freed = sweep_stale_parts(dir.path()).unwrap();

        assert_eq!(freed, 0);
        assert!(cached.exists());
    }
}
