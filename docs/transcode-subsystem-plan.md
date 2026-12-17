# Transcode Subsystem Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Serve audio in a chosen transcode profile from a content-addressed
on-disk cache, for both streaming and a new download endpoint, without
regressing the existing byte-exact streaming path.

**Architecture:** A `TranscodeProfile` enum drives a static params table of
ffmpeg arguments. A `TranscodeService` turns a `(track, profile)` pair into a
path on disk: cache hit returns immediately; cache miss takes a per-key lock
(so one album download spawns one encoder per track, not a dozen per track),
acquires a global concurrency permit, spawns `ffmpeg` to a temp file, and
atomically renames it into place. Handlers then serve that path through the
*existing* Range/ETag code, unchanged. A background task evicts least-recently
used entries when the cache exceeds its size cap.

**Tech Stack:** Rust 2021, axum 0.8, tokio, sqlx, `ffmpeg` CLI (spawned, not
linked), sha2, tempfile (dev only).

**Spec:** `docs/android-app-design.md` — section "P3 — Transcode subsystem",
plus the footprint budget recorded under "ffmpeg: spawn the binary".

## Global Constraints

- Rust edition 2021; toolchain in use is rustc 1.89. Docker builds use
  `rust:1-bookworm`.
- **No new runtime crate dependencies.** Everything needed (`tokio`, `sha2`,
  `anyhow`, `serde`, `uuid`, `chrono`) is already in
  `apps/server/Cargo.toml`. One new **dev**-dependency: `tempfile = "3"`.
- Server footprint budget: no more than a **200MB** increase. The `ffmpeg`
  binary costs ~60–70MB of image; transcode RAM is ~30–80MB per *running*
  encode and is bounded by `TRANSCODE_CONCURRENCY`.
- Every struct/enum under `apps/server/src/dto/` deriving Serialize or
  Deserialize **must** carry `#[api_type("...")]` or an explicit
  `#[serde(rename_all = ...)]`. `mise run lint` fails the build otherwise.
- Wire format is camelCase, produced by the `#[api_type]` macro from
  `amaterasu_macros`, which also emits the ts-rs binding into
  `apps/web/src/lib/bindings/`.
- Commands are **mise tasks**, not raw cargo: `mise run check`,
  `mise run test`, `mise run lint`, `mise run format`.
- `Original` must remain the default profile on `/stream`, so existing
  behaviour is byte-for-byte unchanged when no `profile` query param is sent.
- **Do not commit.** Each task ends with a verification step instead; the
  diffs are left staged-or-unstaged for review.

---

## File Structure

**Created:**

| File | Responsibility |
|---|---|
| `apps/server/src/transcoding/mod.rs` | Module exports |
| `apps/server/src/transcoding/profile.rs` | `TranscodeProfile` enum + static params table |
| `apps/server/src/transcoding/cache.rs` | Cache key derivation and on-disk path layout |
| `apps/server/src/transcoding/encoder.rs` | `Encoder` trait + `FfmpegEncoder` implementation |
| `apps/server/src/transcoding/service.rs` | `TranscodeService`: single-flight, semaphore, ensure-on-disk |
| `apps/server/src/transcoding/eviction.rs` | Size-capped LRU sweep |
| `apps/server/src/dto/response/transcode_response.rs` | `TranscodeProfileResponse` |
| `apps/server/src/dto/request/transcode_request.rs` | `ProfileQuery` |
| `apps/server/src/routes/transcode_routes.rs` | `/transcode/profiles` route |
| `apps/server/src/handlers/transcode_handlers.rs` | Profiles listing handler |

**Modified:**

| File | Change |
|---|---|
| `apps/server/Cargo.toml` | Add `tempfile` dev-dependency |
| `apps/server/src/config.rs` | `transcode_concurrency`, `transcode_cache_max_bytes` |
| `apps/server/src/main.rs` | Create transcodes dir, build service, pass to state |
| `apps/server/src/state.rs` | Hold `Arc<TranscodeService>` |
| `apps/server/src/tasks/mod.rs` | Join the eviction task alongside session cleanup |
| `apps/server/src/handlers/stream_handlers.rs` | Resolve source by profile, then existing Range logic |
| `apps/server/src/repositories/track_repository.rs` | `TrackTagContext` + `find_tag_context` join |
| `apps/server/.sqlx` | Regenerated offline query cache (new query) |
| `apps/server/src/routes/track_routes.rs` | Add `/tracks/{id}/download` |
| `apps/server/src/routes/mod.rs` | Merge `transcode_routes` |
| `apps/server/src/dto/response/mod.rs`, `dto/request/mod.rs` | Re-export new DTOs |
| `apps/server/src/lib.rs` or `main.rs` module list | Declare `mod transcoding;` |
| `Dockerfile` | Install `ffmpeg` in the runtime stage |
| `README.md` | Document the two new env vars |

---

## Task 1: Config and directory bootstrap

**Files:**
- Modify: `apps/server/src/config.rs`
- Modify: `apps/server/Cargo.toml`

**Interfaces:**
- Consumes: nothing.
- Produces: `Config.transcode_concurrency: usize`,
  `Config.transcode_cache_max_bytes: u64`, and the free functions
  `parse_concurrency(Option<&str>, usize) -> usize` and
  `parse_cache_max_bytes(Option<&str>) -> u64`.

- [ ] **Step 1: Add the dev-dependency**

In `apps/server/Cargo.toml`, under `[dev-dependencies]` (it currently holds
only `wiremock`):

```toml
tempfile = "3"
```

- [ ] **Step 2: Write the failing tests**

Append to `apps/server/src/config.rs`:

```rust
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn concurrency_falls_back_to_default_when_unset_or_invalid() {
        assert_eq!(parse_concurrency(None, 4), 4);
        assert_eq!(parse_concurrency(Some("not-a-number"), 4), 4);
        assert_eq!(parse_concurrency(Some(""), 4), 4);
    }

    #[test]
    fn concurrency_is_clamped_to_at_least_one() {
        assert_eq!(parse_concurrency(Some("0"), 4), 1);
    }

    #[test]
    fn concurrency_parses_explicit_value() {
        assert_eq!(parse_concurrency(Some("3"), 4), 3);
    }

    #[test]
    fn cache_max_bytes_defaults_to_ten_gigabytes() {
        assert_eq!(parse_cache_max_bytes(None), 10 * 1024 * 1024 * 1024);
    }

    #[test]
    fn cache_max_bytes_parses_gigabytes() {
        assert_eq!(parse_cache_max_bytes(Some("2")), 2 * 1024 * 1024 * 1024);
    }

    #[test]
    fn cache_max_bytes_allows_zero_to_disable_caching_growth() {
        assert_eq!(parse_cache_max_bytes(Some("0")), 0);
    }
}
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `cargo test -p amaterasu-server config::tests`
Expected: FAIL — `cannot find function parse_concurrency in this scope`.

- [ ] **Step 4: Implement the parsers**

Add to `apps/server/src/config.rs`, next to the existing `optional_env`:

```rust
/// Bounded so a typo cannot start an unbounded number of ffmpeg processes.
fn parse_concurrency(raw: Option<&str>, default: usize) -> usize {
    raw.and_then(|v| v.trim().parse::<usize>().ok())
        .map(|v| v.max(1))
        .unwrap_or(default)
}

/// Expressed in whole gigabytes for operator convenience; 0 means "evict down
/// to nothing", which is the closest thing to disabling the cache.
fn parse_cache_max_bytes(raw: Option<&str>) -> u64 {
    const GIB: u64 = 1024 * 1024 * 1024;
    raw.and_then(|v| v.trim().parse::<u64>().ok())
        .unwrap_or(10)
        .saturating_mul(GIB)
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `cargo test -p amaterasu-server config::tests`
Expected: PASS, 6 tests.

- [ ] **Step 6: Add the fields to Config**

In the `Config` struct, after `cors_allowed_origins`:

```rust
    pub transcode_concurrency: usize,
    pub transcode_cache_max_bytes: u64,
```

In `Config::from_env()`, inside the returned `Ok(Config { ... })`, after
`cors_allowed_origins`:

```rust
            transcode_concurrency: parse_concurrency(
                optional_env("TRANSCODE_CONCURRENCY").as_deref(),
                default_transcode_concurrency(),
            ),
            transcode_cache_max_bytes: parse_cache_max_bytes(
                optional_env("TRANSCODE_CACHE_MAX_GB").as_deref(),
            ),
```

And add the default helper beside the parsers:

```rust
/// Half of available parallelism, so a transcode burst leaves the request path
/// responsive on small hosts. `available_parallelism` fails on some containers;
/// 2 is a safe floor.
fn default_transcode_concurrency() -> usize {
    std::thread::available_parallelism()
        .map(|n| (n.get() / 2).max(1))
        .unwrap_or(2)
}
```

In the manual `impl fmt::Debug for Config`, after the `cors_allowed_origins`
field line:

```rust
            .field("transcode_concurrency", &self.transcode_concurrency)
            .field("transcode_cache_max_bytes", &self.transcode_cache_max_bytes)
```

- [ ] **Step 7: Verify it compiles and all config tests still pass**

Run: `cargo test -p amaterasu-server config::tests && cargo check -p amaterasu-server`
Expected: PASS and a clean check.

---

## Task 2: Transcode profile table

**Files:**
- Create: `apps/server/src/transcoding/profile.rs`
- Create: `apps/server/src/transcoding/mod.rs`
- Modify: `apps/server/src/main.rs` (add `mod transcoding;`)

**Interfaces:**
- Consumes: nothing.
- Produces: `TranscodeProfile` (enum: `Original`, `Mp3_320`, `Opus_128`) with
  `ALL: [TranscodeProfile; 3]`, `slug(self) -> &'static str`,
  `label(self) -> &'static str`, `is_passthrough(self) -> bool`,
  `extension(self) -> Option<&'static str>`, `mime(self) -> Option<&'static str>`,
  `bitrate_kbps(self) -> Option<u32>`, `ffmpeg_args(self) -> &'static [&'static str]`,
  and `FromStr` yielding `()` on error. Serde wire values are `original`,
  `mp3-320`, `opus-128`.

- [ ] **Step 1: Write the failing tests**

Create `apps/server/src/transcoding/profile.rs` containing only this test
module for now:

```rust
#[cfg(test)]
mod tests {
    use super::*;
    use std::str::FromStr;

    #[test]
    fn slugs_round_trip_through_from_str() {
        for p in TranscodeProfile::ALL {
            assert_eq!(TranscodeProfile::from_str(p.slug()), Ok(p));
        }
    }

    #[test]
    fn unknown_slug_is_rejected() {
        assert!(TranscodeProfile::from_str("flac-lossless").is_err());
        assert!(TranscodeProfile::from_str("").is_err());
    }

    #[test]
    fn default_profile_is_original() {
        assert_eq!(TranscodeProfile::default(), TranscodeProfile::Original);
    }

    #[test]
    fn only_original_is_passthrough() {
        assert!(TranscodeProfile::Original.is_passthrough());
        assert!(!TranscodeProfile::Mp3_320.is_passthrough());
        assert!(!TranscodeProfile::Opus_128.is_passthrough());
    }

    #[test]
    fn passthrough_has_no_container_of_its_own() {
        assert_eq!(TranscodeProfile::Original.extension(), None);
        assert_eq!(TranscodeProfile::Original.mime(), None);
        assert_eq!(TranscodeProfile::Original.bitrate_kbps(), None);
        assert!(TranscodeProfile::Original.ffmpeg_args().is_empty());
    }

    #[test]
    fn encoded_profiles_declare_container_and_bitrate() {
        assert_eq!(TranscodeProfile::Mp3_320.extension(), Some("mp3"));
        assert_eq!(TranscodeProfile::Mp3_320.mime(), Some("audio/mpeg"));
        assert_eq!(TranscodeProfile::Mp3_320.bitrate_kbps(), Some(320));

        assert_eq!(TranscodeProfile::Opus_128.extension(), Some("opus"));
        assert_eq!(TranscodeProfile::Opus_128.mime(), Some("audio/ogg"));
        assert_eq!(TranscodeProfile::Opus_128.bitrate_kbps(), Some(128));
    }

    #[test]
    fn encoded_profiles_pin_their_codec_and_container_in_args() {
        let mp3 = TranscodeProfile::Mp3_320.ffmpeg_args();
        assert!(mp3.contains(&"libmp3lame"));
        assert!(mp3.contains(&"320k"));
        // -f pins the container so ffmpeg never infers it from the temp path.
        assert!(mp3.contains(&"-f") && mp3.contains(&"mp3"));

        let opus = TranscodeProfile::Opus_128.ffmpeg_args();
        assert!(opus.contains(&"libopus"));
        assert!(opus.contains(&"128k"));
        assert!(opus.contains(&"-f") && opus.contains(&"opus"));
    }

    #[test]
    fn serde_wire_values_are_the_slugs() {
        let json = serde_json::to_string(&TranscodeProfile::Mp3_320).unwrap();
        assert_eq!(json, "\"mp3-320\"");
        let back: TranscodeProfile = serde_json::from_str("\"opus-128\"").unwrap();
        assert_eq!(back, TranscodeProfile::Opus_128);
    }
}
```

Create `apps/server/src/transcoding/mod.rs`:

```rust
pub mod profile;

pub use profile::TranscodeProfile;
```

And add `mod transcoding;` to the module declarations in
`apps/server/src/main.rs`, alongside the existing `mod streaming;`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cargo test -p amaterasu-server transcoding::profile`
Expected: FAIL — `cannot find type TranscodeProfile in this scope`.

- [ ] **Step 3: Implement the profile table**

Prepend to `apps/server/src/transcoding/profile.rs` (above the test module):

```rust
use std::str::FromStr;

use amaterasu_macros::api_type;
use serde::{Deserialize, Serialize};

/// Delivery formats the server can produce for a track.
///
/// `Original` is passthrough: the source file is served untouched, which is
/// what `/stream` has always done and remains its default.
#[api_type("response/transcode")]
#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Hash, Default)]
pub enum TranscodeProfile {
    #[default]
    #[serde(rename = "original")]
    Original,
    #[serde(rename = "mp3-320")]
    Mp3_320,
    #[serde(rename = "opus-128")]
    Opus_128,
}

impl TranscodeProfile {
    pub const ALL: [TranscodeProfile; 3] =
        [Self::Original, Self::Mp3_320, Self::Opus_128];

    /// Stable identifier used in query params, cache filenames and the wire
    /// format. Changing one of these invalidates cache entries by design.
    pub fn slug(self) -> &'static str {
        match self {
            Self::Original => "original",
            Self::Mp3_320 => "mp3-320",
            Self::Opus_128 => "opus-128",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Original => "Original",
            Self::Mp3_320 => "MP3 320 kbps",
            Self::Opus_128 => "Opus 128 kbps",
        }
    }

    pub fn is_passthrough(self) -> bool {
        matches!(self, Self::Original)
    }

    /// `None` for passthrough, whose container is whatever the source is.
    pub fn extension(self) -> Option<&'static str> {
        match self {
            Self::Original => None,
            Self::Mp3_320 => Some("mp3"),
            Self::Opus_128 => Some("opus"),
        }
    }

    pub fn mime(self) -> Option<&'static str> {
        match self {
            Self::Original => None,
            Self::Mp3_320 => Some("audio/mpeg"),
            Self::Opus_128 => Some("audio/ogg"),
        }
    }

    pub fn bitrate_kbps(self) -> Option<u32> {
        match self {
            Self::Original => None,
            Self::Mp3_320 => Some(320),
            Self::Opus_128 => Some(128),
        }
    }

    /// Output-side ffmpeg arguments. The input path, metadata arguments and
    /// output path are supplied by the encoder.
    ///
    /// MP3 carries embedded cover art through as an attached picture; Ogg/Opus
    /// cover art is poorly supported by ffmpeg's muxer, so art is dropped there
    /// and clients rely on separately cached cover images instead.
    pub fn ffmpeg_args(self) -> &'static [&'static str] {
        match self {
            Self::Original => &[],
            Self::Mp3_320 => &[
                "-map", "0:a:0",
                "-map", "0:v:0?",
                "-c:a", "libmp3lame",
                "-b:a", "320k",
                "-c:v", "copy",
                "-disposition:v:0", "attached_pic",
                "-id3v2_version", "3",
                "-f", "mp3",
            ],
            Self::Opus_128 => &[
                "-map", "0:a:0",
                "-vn",
                "-c:a", "libopus",
                "-b:a", "128k",
                "-vbr", "on",
                "-application", "audio",
                "-f", "opus",
            ],
        }
    }
}

impl FromStr for TranscodeProfile {
    type Err = ();

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Self::ALL
            .into_iter()
            .find(|p| p.slug() == s)
            .ok_or(())
    }
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cargo test -p amaterasu-server transcoding::profile`
Expected: PASS, 8 tests.

- [ ] **Step 5: Verify the lint and the generated binding**

Run: `mise run lint && cargo test -p amaterasu-server`
Expected: lint passes; a `TranscodeProfile` binding appears at
`apps/web/src/lib/bindings/response/transcode/transcode-profile.ts`.

---

## Task 3: Cache key and path layout

**Files:**
- Create: `apps/server/src/transcoding/cache.rs`
- Modify: `apps/server/src/transcoding/mod.rs`

**Interfaces:**
- Consumes: `TranscodeProfile` from Task 2.
- Produces: `TrackTags` (struct with `title`, `artist`, `album`, `track_no`,
  `disc`, `date` — all `Option<String>` except `track_no`/`disc` which are
  `Option<i32>`), `metadata_fingerprint(&TrackTags) -> String`,
  `cache_key(audio_hash: &[u8], fingerprint: &str, profile: TranscodeProfile) -> String`,
  `cache_path(root: &Path, key: &str, profile: TranscodeProfile) -> PathBuf`.

**Why a metadata fingerprint:** tags are embedded at encode time, but editing a
track's metadata (admin editing, MusicBrainz enrichment) does not change its
audio bytes — so `audio_hash` alone would serve stale tags forever. Folding a
tag fingerprint into the key keeps entries immutable while invalidating
correctly.

- [ ] **Step 1: Write the failing tests**

Create `apps/server/src/transcoding/cache.rs` with only this test module:

```rust
#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    fn tags() -> TrackTags {
        TrackTags {
            title: Some("Blue Monday".into()),
            artist: Some("New Order".into()),
            album: Some("Power, Corruption & Lies".into()),
            track_no: Some(3),
            disc: Some(1),
            date: Some("1983".into()),
        }
    }

    #[test]
    fn fingerprint_is_stable_for_identical_tags() {
        assert_eq!(metadata_fingerprint(&tags()), metadata_fingerprint(&tags()));
    }

    #[test]
    fn fingerprint_changes_when_any_field_changes() {
        let base = metadata_fingerprint(&tags());

        let mut renamed = tags();
        renamed.title = Some("Blue Monday '88".into());
        assert_ne!(metadata_fingerprint(&renamed), base);

        let mut renumbered = tags();
        renumbered.track_no = Some(4);
        assert_ne!(metadata_fingerprint(&renumbered), base);

        let mut cleared = tags();
        cleared.album = None;
        assert_ne!(metadata_fingerprint(&cleared), base);
    }

    #[test]
    fn fingerprint_does_not_confuse_field_boundaries() {
        // "ab" + "c" must not collide with "a" + "bc".
        let mut left = tags();
        left.title = Some("ab".into());
        left.artist = Some("c".into());

        let mut right = tags();
        right.title = Some("a".into());
        right.artist = Some("bc".into());

        assert_ne!(metadata_fingerprint(&left), metadata_fingerprint(&right));
    }

    #[test]
    fn cache_key_varies_by_audio_hash_profile_and_metadata() {
        let fp = metadata_fingerprint(&tags());
        let a = cache_key(&[1, 2, 3, 4], &fp, TranscodeProfile::Mp3_320);
        let b = cache_key(&[9, 9, 9, 9], &fp, TranscodeProfile::Mp3_320);
        let c = cache_key(&[1, 2, 3, 4], &fp, TranscodeProfile::Opus_128);
        let d = cache_key(&[1, 2, 3, 4], "different", TranscodeProfile::Mp3_320);

        assert_ne!(a, b);
        assert_ne!(a, c);
        assert_ne!(a, d);
    }

    #[test]
    fn cache_key_is_filename_safe() {
        let key = cache_key(&[0xde, 0xad], &metadata_fingerprint(&tags()), TranscodeProfile::Opus_128);
        assert!(key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'));
    }

    #[test]
    fn cache_path_sharded_by_first_two_characters() {
        let key = "abcdef123456";
        let path = cache_path(Path::new("/data/transcodes"), key, TranscodeProfile::Mp3_320);
        assert_eq!(path, Path::new("/data/transcodes/ab/abcdef123456.mp3"));
    }

    #[test]
    fn cache_path_for_short_key_still_shards() {
        let path = cache_path(Path::new("/t"), "a", TranscodeProfile::Mp3_320);
        assert_eq!(path, Path::new("/t/a/a.mp3"));
    }
}
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cargo test -p amaterasu-server transcoding::cache`
Expected: FAIL — `cannot find type TrackTags in this scope`.

- [ ] **Step 3: Implement the cache addressing**

Prepend to `apps/server/src/transcoding/cache.rs`:

```rust
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use crate::transcoding::profile::TranscodeProfile;

/// The tag fields embedded into a transcoded file. Kept separate from the
/// `Track` entity so the cache layer stays testable without a database.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TrackTags {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub track_no: Option<i32>,
    pub disc: Option<i32>,
    pub date: Option<String>,
}

/// Short digest of everything that ends up written into the output file's tags.
///
/// Fields are length-prefixed so that ("ab", "c") and ("a", "bc") cannot
/// produce the same digest. Each field also carries an explicit presence
/// discriminant, so `None` and `Some("")` — both of which would otherwise
/// feed the hasher the same empty byte string — produce different digests.
pub fn metadata_fingerprint(tags: &TrackTags) -> String {
    let mut hasher = Sha256::new();

    let mut feed = |present: bool, bytes: &[u8]| {
        hasher.update([present as u8]);
        hasher.update((bytes.len() as u64).to_le_bytes());
        hasher.update(bytes);
    };

    feed(tags.title.is_some(), tags.title.as_deref().unwrap_or_default().as_bytes());
    feed(tags.artist.is_some(), tags.artist.as_deref().unwrap_or_default().as_bytes());
    feed(tags.album.is_some(), tags.album.as_deref().unwrap_or_default().as_bytes());
    feed(tags.date.is_some(), tags.date.as_deref().unwrap_or_default().as_bytes());
    feed(tags.track_no.is_some(), &tags.track_no.unwrap_or(-1).to_le_bytes());
    feed(tags.disc.is_some(), &tags.disc.unwrap_or(-1).to_le_bytes());

    let digest = hasher.finalize();
    hex_prefix(&digest, 8)
}

/// `{audio}-{metadata}-{profile}` — immutable once written, so any change to
/// bytes, tags or encoding settings lands on a different path.
pub fn cache_key(audio_hash: &[u8], fingerprint: &str, profile: TranscodeProfile) -> String {
    format!(
        "{}-{}-{}",
        hex_prefix(audio_hash, 16),
        fingerprint,
        profile.slug()
    )
}

/// Sharded one level deep so a large library does not put a million entries in
/// a single directory.
pub fn cache_path(root: &Path, key: &str, profile: TranscodeProfile) -> PathBuf {
    let shard: String = key.chars().take(2).collect();
    let ext = profile.extension().unwrap_or("bin");
    root.join(shard).join(format!("{key}.{ext}"))
}

fn hex_prefix(bytes: &[u8], take: usize) -> String {
    bytes
        .iter()
        .take(take)
        .map(|b| format!("{b:02x}"))
        .collect()
}
```

Extend `apps/server/src/transcoding/mod.rs`:

```rust
pub mod cache;
pub mod profile;

pub use cache::{cache_key, cache_path, metadata_fingerprint, TrackTags};
pub use profile::TranscodeProfile;
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cargo test -p amaterasu-server transcoding::cache`
Expected: PASS, 7 tests.

- [ ] **Step 5: Verify the whole crate still compiles**

Run: `cargo check -p amaterasu-server`
Expected: clean.

---

## Task 4: ffmpeg encoder

**Files:**
- Create: `apps/server/src/transcoding/encoder.rs`
- Modify: `apps/server/src/transcoding/mod.rs`
- Modify: `Dockerfile`

**Interfaces:**
- Consumes: `TranscodeProfile`, `TrackTags` from Tasks 2–3.
- Produces: `EncodeRequest { src: PathBuf, dst: PathBuf, profile: TranscodeProfile, tags: TrackTags }`,
  `type EncodeFuture<'a> = Pin<Box<dyn Future<Output = anyhow::Result<()>> + Send + 'a>>`,
  `trait Encoder: Send + Sync + 'static { fn encode<'a>(&'a self, req: &'a EncodeRequest) -> EncodeFuture<'a>; }`,
  `struct FfmpegEncoder { binary: String }` with `FfmpegEncoder::new()`, and
  `build_args(req: &EncodeRequest) -> Vec<String>`.

The trait is written with a boxed future rather than `async fn` so it stays
object-safe — `AppState` holds an `Arc<dyn Encoder>`, and tests substitute a
counting fake.

- [ ] **Step 1: Write the failing tests**

Create `apps/server/src/transcoding/encoder.rs` with only this test module:

```rust
#[cfg(test)]
mod tests {
    use super::*;
    use crate::transcoding::profile::TranscodeProfile;
    use std::path::PathBuf;

    fn req(profile: TranscodeProfile) -> EncodeRequest {
        EncodeRequest {
            src: PathBuf::from("/music/a.flac"),
            dst: PathBuf::from("/data/transcodes/ab/key.mp3"),
            profile,
            tags: TrackTags {
                title: Some("Song".into()),
                artist: Some("Artist".into()),
                album: Some("Album".into()),
                track_no: Some(2),
                disc: Some(1),
                date: Some("1999".into()),
            },
        }
    }

    #[test]
    fn args_overwrite_without_prompting_and_stay_quiet() {
        let args = build_args(&req(TranscodeProfile::Mp3_320));
        assert!(args.contains(&"-y".to_string()));
        assert!(args.contains(&"-nostdin".to_string()));
    }

    #[test]
    fn args_place_input_before_profile_args_and_output_last() {
        let args = build_args(&req(TranscodeProfile::Mp3_320));
        let i = args.iter().position(|a| a == "-i").unwrap();
        assert_eq!(args[i + 1], "/music/a.flac");

        let codec = args.iter().position(|a| a == "libmp3lame").unwrap();
        assert!(i < codec, "input must precede output-side args");

        assert_eq!(args.last().unwrap(), "/data/transcodes/ab/key.mp3");
    }

    #[test]
    fn args_include_profile_arguments_verbatim() {
        let args = build_args(&req(TranscodeProfile::Opus_128));
        for expected in TranscodeProfile::Opus_128.ffmpeg_args() {
            assert!(args.contains(&expected.to_string()), "missing {expected}");
        }
    }

    #[test]
    fn args_carry_tags_as_metadata_pairs() {
        let args = build_args(&req(TranscodeProfile::Mp3_320));
        let joined = args.join(" ");
        assert!(joined.contains("title=Song"));
        assert!(joined.contains("artist=Artist"));
        assert!(joined.contains("album=Album"));
        assert!(joined.contains("track=2"));
        assert!(joined.contains("disc=1"));
        assert!(joined.contains("date=1999"));
    }

    #[test]
    fn args_clear_source_tags_before_writing_our_own() {
        let args = build_args(&req(TranscodeProfile::Mp3_320));
        let i = args.iter().position(|a| a == "-map_metadata").unwrap();
        assert_eq!(args[i + 1], "-1");
    }

    #[test]
    fn absent_tags_are_omitted_rather_than_written_empty() {
        let mut r = req(TranscodeProfile::Mp3_320);
        r.tags.album = None;
        r.tags.disc = None;
        let joined = build_args(&r).join(" ");
        assert!(!joined.contains("album="));
        assert!(!joined.contains("disc="));
        assert!(joined.contains("title=Song"));
    }

    // Exercises the real binary. Ignored by default so the suite does not
    // depend on ffmpeg being installed; run explicitly in CI and locally.
    #[tokio::test]
    #[ignore = "requires the ffmpeg binary"]
    async fn ffmpeg_encodes_a_wav_fixture_to_mp3() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("in.wav");
        let dst = dir.path().join("out.mp3");
        std::fs::write(&src, silent_wav(1)).unwrap();

        let encoder = FfmpegEncoder::new();
        let request = EncodeRequest {
            src,
            dst: dst.clone(),
            profile: TranscodeProfile::Mp3_320,
            tags: TrackTags { title: Some("Fixture".into()), ..Default::default() },
        };
        encoder.encode(&request).await.expect("encode should succeed");

        let bytes = std::fs::read(&dst).unwrap();
        assert!(bytes.len() > 512, "output suspiciously small");
        // ID3v2 header, since -id3v2_version 3 is requested.
        assert_eq!(&bytes[..3], b"ID3");
    }

    #[tokio::test]
    #[ignore = "requires the ffmpeg binary"]
    async fn ffmpeg_reports_failure_for_a_non_audio_input() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("in.wav");
        let dst = dir.path().join("out.mp3");
        std::fs::write(&src, b"this is not audio").unwrap();

        let encoder = FfmpegEncoder::new();
        let request = EncodeRequest {
            src,
            dst,
            profile: TranscodeProfile::Mp3_320,
            tags: TrackTags::default(),
        };
        assert!(encoder.encode(&request).await.is_err());
    }

    /// Minimal 8kHz mono 16-bit PCM WAV of `seconds` of silence.
    #[cfg(test)]
    fn silent_wav(seconds: u32) -> Vec<u8> {
        const RATE: u32 = 8000;
        let samples = RATE * seconds;
        let data_len = samples * 2;
        let mut w = Vec::new();
        w.extend_from_slice(b"RIFF");
        w.extend_from_slice(&(36 + data_len).to_le_bytes());
        w.extend_from_slice(b"WAVEfmt ");
        w.extend_from_slice(&16u32.to_le_bytes());
        w.extend_from_slice(&1u16.to_le_bytes()); // PCM
        w.extend_from_slice(&1u16.to_le_bytes()); // mono
        w.extend_from_slice(&RATE.to_le_bytes());
        w.extend_from_slice(&(RATE * 2).to_le_bytes()); // byte rate
        w.extend_from_slice(&2u16.to_le_bytes()); // block align
        w.extend_from_slice(&16u16.to_le_bytes()); // bits
        w.extend_from_slice(b"data");
        w.extend_from_slice(&data_len.to_le_bytes());
        w.resize(w.len() + data_len as usize, 0);
        w
    }
}
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cargo test -p amaterasu-server transcoding::encoder`
Expected: FAIL — `cannot find type EncodeRequest in this scope`.

- [ ] **Step 3: Implement the encoder**

Prepend to `apps/server/src/transcoding/encoder.rs`:

```rust
use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::process::Stdio;

use tokio::process::Command;

use crate::transcoding::cache::TrackTags;
use crate::transcoding::profile::TranscodeProfile;

#[derive(Debug, Clone)]
pub struct EncodeRequest {
    pub src: PathBuf,
    pub dst: PathBuf,
    pub profile: TranscodeProfile,
    pub tags: TrackTags,
}

pub type EncodeFuture<'a> =
    Pin<Box<dyn Future<Output = anyhow::Result<()>> + Send + 'a>>;

/// Object-safe so `TranscodeService` can hold `Arc<dyn Encoder>` and tests can
/// substitute a fake without spawning processes.
pub trait Encoder: Send + Sync + 'static {
    fn encode<'a>(&'a self, req: &'a EncodeRequest) -> EncodeFuture<'a>;
}

pub struct FfmpegEncoder {
    binary: String,
}

impl FfmpegEncoder {
    pub fn new() -> Self {
        Self {
            binary: std::env::var("FFMPEG_BINARY").unwrap_or_else(|_| "ffmpeg".to_string()),
        }
    }
}

impl Default for FfmpegEncoder {
    fn default() -> Self {
        Self::new()
    }
}

impl Encoder for FfmpegEncoder {
    fn encode<'a>(&'a self, req: &'a EncodeRequest) -> EncodeFuture<'a> {
        Box::pin(async move {
            let args = build_args(req);
            let output = Command::new(&self.binary)
                .args(&args)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::piped())
                // Addition made during implementation, not in the original
                // plan: if the calling future is dropped (client disconnect,
                // cancelled request) while ffmpeg is still running, this
                // kills the child instead of leaving it to keep writing the
                // abandoned temp file.
                .kill_on_drop(true)
                .output()
                .await
                .map_err(|e| anyhow::anyhow!("failed to spawn {}: {e}", self.binary))?;

            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr);
                // ffmpeg is verbose; the tail carries the actual diagnosis.
                let tail: String = stderr.lines().rev().take(5).collect::<Vec<_>>()
                    .into_iter().rev().collect::<Vec<_>>().join("\n");
                anyhow::bail!("ffmpeg exited with {}: {tail}", output.status);
            }
            Ok(())
        })
    }
}

/// `-map_metadata -1` drops whatever the source carried so the tags we write
/// are the only ones present; the library database, not the file, is the
/// source of truth for metadata.
pub fn build_args(req: &EncodeRequest) -> Vec<String> {
    let mut args: Vec<String> = vec![
        "-nostdin".into(),
        "-y".into(),
        "-loglevel".into(),
        "error".into(),
        "-i".into(),
        req.src.to_string_lossy().into_owned(),
        "-map_metadata".into(),
        "-1".into(),
    ];

    args.extend(req.profile.ffmpeg_args().iter().map(|s| s.to_string()));

    let mut meta = |key: &str, value: String| {
        args.push("-metadata".into());
        args.push(format!("{key}={value}"));
    };

    if let Some(v) = req.tags.title.as_deref() {
        meta("title", v.to_string());
    }
    if let Some(v) = req.tags.artist.as_deref() {
        meta("artist", v.to_string());
    }
    if let Some(v) = req.tags.album.as_deref() {
        meta("album", v.to_string());
    }
    if let Some(v) = req.tags.date.as_deref() {
        meta("date", v.to_string());
    }
    if let Some(v) = req.tags.track_no {
        meta("track", v.to_string());
    }
    if let Some(v) = req.tags.disc {
        meta("disc", v.to_string());
    }

    args.push(req.dst.to_string_lossy().into_owned());
    args
}
```

Extend `apps/server/src/transcoding/mod.rs`:

```rust
pub mod cache;
pub mod encoder;
pub mod profile;

pub use cache::{cache_key, cache_path, metadata_fingerprint, TrackTags};
pub use encoder::{EncodeRequest, Encoder, FfmpegEncoder};
pub use profile::TranscodeProfile;
```

- [ ] **Step 4: Run the unit tests**

Run: `cargo test -p amaterasu-server transcoding::encoder`
Expected: PASS, 6 tests; 2 ignored.

- [ ] **Step 5: Run the ffmpeg integration tests**

Run: `cargo test -p amaterasu-server transcoding::encoder -- --ignored`
Expected: PASS, 2 tests. If ffmpeg is missing locally, install it first —
these are the only tests that prove the arguments are actually valid.

- [ ] **Step 6: Add ffmpeg to the runtime image**

In `Dockerfile`, Stage 3 (`FROM debian:bookworm-slim`), add `ffmpeg` to the
existing `apt-get install` list, after `nginx`:

```dockerfile
    nginx \
    ffmpeg \
    libavcodec59 \
```

- [ ] **Step 7: Verify the image still builds**

Run: `docker build -t amaterasu-ffmpeg-check .`
Expected: build succeeds. Then confirm the binary and encoders are present:

```bash
docker run --rm --entrypoint ffmpeg amaterasu-ffmpeg-check -hide_banner -encoders | grep -E "libmp3lame|libopus"
```

Expected: both lines present.

---

## Task 5: TranscodeService — single-flight and concurrency cap

**Files:**
- Create: `apps/server/src/transcoding/service.rs`
- Modify: `apps/server/src/transcoding/mod.rs`

**Interfaces:**
- Consumes: everything from Tasks 2–4.
- Produces: `TranscodeService::new(root: PathBuf, encoder: Arc<dyn Encoder>, concurrency: usize) -> Self`
  and `async fn ensure(&self, src: &Path, audio_hash: &[u8], tags: &TrackTags, profile: TranscodeProfile) -> anyhow::Result<PathBuf>`.
  `ensure` returns `src` unchanged for `TranscodeProfile::Original`.

- [ ] **Step 1: Write the failing tests**

Create `apps/server/src/transcoding/service.rs` with only this test module:

```rust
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

    struct FailingEncoder;

    impl Encoder for FailingEncoder {
        fn encode<'a>(&'a self, _req: &'a EncodeRequest) -> EncodeFuture<'a> {
            Box::pin(async move { anyhow::bail!("encoder exploded") })
        }
    }

    fn service_with(
        root: &std::path::Path,
        calls: Arc<AtomicUsize>,
        delay_ms: u64,
    ) -> TranscodeService {
        TranscodeService::new(
            root.to_path_buf(),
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
            .ensure(&src, &[1, 2, 3], &TrackTags::default(), TranscodeProfile::Original)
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
            .ensure(&src, &[1, 2, 3], &TrackTags::default(), TranscodeProfile::Mp3_320)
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

        let first = svc.ensure(&src, &[1], &TrackTags::default(), TranscodeProfile::Mp3_320).await.unwrap();
        let second = svc.ensure(&src, &[1], &TrackTags::default(), TranscodeProfile::Mp3_320).await.unwrap();

        assert_eq!(first, second);
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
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
                svc.ensure(&src, &[7], &TrackTags::default(), TranscodeProfile::Mp3_320).await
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

        let a = svc.ensure(&src, &[1], &TrackTags::default(), TranscodeProfile::Mp3_320).await.unwrap();
        let b = svc.ensure(&src, &[1], &TrackTags::default(), TranscodeProfile::Opus_128).await.unwrap();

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

        let before = TrackTags { title: Some("Old".into()), ..Default::default() };
        let after = TrackTags { title: Some("New".into()), ..Default::default() };

        let a = svc.ensure(&src, &[1], &before, TranscodeProfile::Mp3_320).await.unwrap();
        let b = svc.ensure(&src, &[1], &after, TranscodeProfile::Mp3_320).await.unwrap();

        assert_ne!(a, b, "metadata edit must invalidate the cached entry");
        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn a_failed_encode_leaves_no_partial_file_behind() {
        let dir = tempfile::tempdir().unwrap();
        let svc = TranscodeService::new(dir.path().to_path_buf(), Arc::new(FailingEncoder), 2);

        let src = dir.path().join("song.flac");
        tokio::fs::write(&src, b"flac").await.unwrap();

        let result = svc.ensure(&src, &[1], &TrackTags::default(), TranscodeProfile::Mp3_320).await;
        assert!(result.is_err());

        let expected = cache_path(
            dir.path(),
            &cache_key(&[1], &metadata_fingerprint(&TrackTags::default()), TranscodeProfile::Mp3_320),
            TranscodeProfile::Mp3_320,
        );
        assert!(!expected.exists(), "a failed encode must not publish an entry");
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

    #[tokio::test]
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cargo test -p amaterasu-server transcoding::service`
Expected: FAIL — `cannot find type TranscodeService in this scope`.

- [ ] **Step 3: Implement the service**

Prepend to `apps/server/src/transcoding/service.rs`:

```rust
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex as StdMutex};

use tokio::sync::{Mutex, Semaphore};

use crate::transcoding::cache::{cache_key, cache_path, metadata_fingerprint, TrackTags};
use crate::transcoding::encoder::{EncodeFuture, EncodeRequest, Encoder};
use crate::transcoding::profile::TranscodeProfile;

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
    encoder: Arc<dyn Encoder>,
    /// Bounds how many ffmpeg processes exist at once. The RAM ceiling for the
    /// whole subsystem is roughly this times ~80MB.
    permits: Arc<Semaphore>,
    /// One lock per cache key, so an album download runs one encode per track
    /// rather than one per concurrent request.
    inflight: StdMutex<HashMap<String, Arc<Mutex<()>>>>,
}

impl TranscodeService {
    pub fn new(root: PathBuf, encoder: Arc<dyn Encoder>, concurrency: usize) -> Self {
        Self {
            root,
            encoder,
            permits: Arc::new(Semaphore::new(concurrency.max(1))),
            inflight: StdMutex::new(HashMap::new()),
        }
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

        let key = cache_key(audio_hash, &metadata_fingerprint(tags), profile);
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
            self.release(&key);
            return Ok(dst);
        }

        let result = self.encode_to(src, &dst, tags, profile).await;
        drop(_guard);
        self.release(&key);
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
        // key: a per-key name here is a genuine corruption vector — a
        // cancelled encode's orphaned writer and a retry would share one
        // temp path, and the retry's rename could publish bytes interleaved
        // with the straggler's.
        let ext = dst.extension().and_then(|e| e.to_str()).unwrap_or("tmp");
        let attempt = ATTEMPT_COUNTER.fetch_add(1, Ordering::Relaxed);
        let tmp = dst.with_extension(format!("{ext}.{}.{attempt}.part", std::process::id()));

        let request = EncodeRequest {
            src: src.to_path_buf(),
            dst: tmp.clone(),
            profile,
            tags: tags.clone(),
        };

        match self.encoder.encode(&request).await {
            Ok(()) => {
                tokio::fs::rename(&tmp, dst).await?;
                Ok(())
            }
            Err(e) => {
                let _ = tokio::fs::remove_file(&tmp).await;
                Err(e)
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
    fn release(&self, key: &str) {
        let mut map = self.inflight.lock().expect("inflight map poisoned");
        if let Some(existing) = map.get(key) {
            // 2 = the map's reference plus our caller's clone.
            if Arc::strong_count(existing) <= 2 {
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
```

Extend `apps/server/src/transcoding/mod.rs`:

```rust
pub mod cache;
pub mod encoder;
pub mod eviction;
pub mod profile;
pub mod service;

pub use cache::{cache_key, cache_path, metadata_fingerprint, TrackTags};
pub use encoder::{EncodeRequest, Encoder, FfmpegEncoder};
pub use profile::TranscodeProfile;
pub use service::TranscodeService;
```

(The `eviction` line will not compile until Task 6; add it then if you prefer
to keep the tree green — otherwise create an empty `eviction.rs` now.)

- [ ] **Step 4: Run tests to verify they pass**

Run: `cargo test -p amaterasu-server transcoding::service`
Expected: PASS, 9 tests. The `concurrent_requests_for_one_key_encode_exactly_once`
test is the one that matters most — if it reports more than 1, single-flight is
broken and an album download will melt the server.

- [ ] **Step 5: Verify the crate compiles and clippy is clean**

Run: `cargo check -p amaterasu-server && cargo clippy -p amaterasu-server`
Expected: no errors, no new warnings.

---

## Task 6: LRU eviction sweep

**Files:**
- Create: `apps/server/src/transcoding/eviction.rs`
- Modify: `apps/server/src/tasks/mod.rs`
- Create: `apps/server/src/tasks/transcode_tasks.rs`

**Interfaces:**
- Consumes: `TranscodeService::root()` from Task 5.
- Produces: `CacheEntry { path: PathBuf, size: u64, modified: SystemTime }`,
  `collect_entries(root: &Path) -> std::io::Result<Vec<CacheEntry>>`,
  `select_for_eviction(entries: Vec<CacheEntry>, max_bytes: u64) -> Vec<PathBuf>`,
  `sweep(root: &Path, max_bytes: u64) -> std::io::Result<u64>` (returns bytes
  freed), and `transcode_cache_eviction_task(state: AppState, max_bytes: u64)`.

**Addition made during implementation, not in the original plan:** a second
sweep, `sweep_stale_parts(root: &Path) -> std::io::Result<u64>`, plus the
`STALE_PART_THRESHOLD: Duration` constant (6 hours) it compares against. A
`.part` file older than the threshold is an orphan — the writer that was
producing it is gone (e.g. a cancelled request whose error-cleanup path in
`TranscodeService::encode_to` never ran) — and is deleted; a fresh `.part`
file, which is a live encode in progress, is left alone. It walks the same
shard layout as `collect_entries` but inverts its filter, so the two sweeps
can never touch the same file. Wired into the same background-task loop as
`sweep` in `apps/server/src/tasks/transcode_tasks.rs`.

- [ ] **Step 1: Write the failing tests**

Create `apps/server/src/transcoding/eviction.rs` with only this test module:

```rust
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
        assert_eq!(entries.len(), 1, "in-progress encodes must not be counted or evicted");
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
        std::fs::OpenOptions::new().append(true).open(&old).unwrap()
            .set_modified(past).unwrap();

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
}
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cargo test -p amaterasu-server transcoding::eviction`
Expected: FAIL — `cannot find type CacheEntry in this scope`.

- [ ] **Step 3: Implement eviction**

Prepend to `apps/server/src/transcoding/eviction.rs`:

```rust
use std::path::{Path, PathBuf};
use std::time::SystemTime;

#[derive(Debug, Clone)]
pub struct CacheEntry {
    pub path: PathBuf,
    pub size: u64,
    pub modified: SystemTime,
}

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
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cargo test -p amaterasu-server transcoding::eviction`
Expected: PASS, 9 tests.

- [ ] **Step 5: Add the background task**

Create `apps/server/src/tasks/transcode_tasks.rs`:

```rust
use std::time::Duration;

use tokio::time::sleep;

use crate::{state::AppState, transcoding::eviction::sweep};

/// Sweeping every 30 minutes keeps the cache near its cap without doing a full
/// directory walk on the request path.
pub const TRANSCODE_SWEEP_INTERVAL: Duration = Duration::from_secs(60 * 30);

pub async fn evict_transcode_cache_task(state: AppState, max_bytes: u64) {
    loop {
        let root = state.transcoder.root().to_path_buf();
        let result = tokio::task::spawn_blocking(move || sweep(&root, max_bytes)).await;

        match result {
            Ok(Ok(freed)) if freed > 0 => {
                tracing::info!("Evicted {freed} bytes from the transcode cache");
            }
            Ok(Ok(_)) => {}
            Ok(Err(e)) => tracing::warn!("Transcode cache sweep failed: {e}"),
            Err(e) => tracing::warn!("Transcode cache sweep panicked: {e}"),
        }

        sleep(TRANSCODE_SWEEP_INTERVAL).await;
    }
}
```

Rewrite `apps/server/src/tasks/mod.rs` — note it currently returns a *single*
future and therefore runs exactly one task; it must now drive two:

```rust
use crate::{
    state::AppState,
    tasks::{
        auth_tasks::delete_expired_sessions_tasks,
        transcode_tasks::evict_transcode_cache_task,
    },
};

mod auth_tasks;
mod transcode_tasks;

/// Both loops run forever; `join` keeps them on the single spawned task rather
/// than requiring the caller to remember to spawn each one.
pub async fn initialize_background_tasks(state: AppState, transcode_cache_max_bytes: u64) {
    tokio::join!(
        delete_expired_sessions_tasks(state.clone()),
        evict_transcode_cache_task(state, transcode_cache_max_bytes),
    );
}
```

- [ ] **Step 6: Verify compilation is blocked only on AppState**

Run: `cargo check -p amaterasu-server`
Expected: FAIL with `no field 'transcoder' on type AppState` — that is Task 7's
job. Everything else must be clean.

---

## Task 7: Wire the service into AppState and startup

**Files:**
- Modify: `apps/server/src/state.rs`
- Modify: `apps/server/src/main.rs`

**Interfaces:**
- Consumes: `TranscodeService` (Task 5), `initialize_background_tasks` (Task 6),
  `Config.transcode_*` (Task 1).
- Produces: `AppState.transcoder: Arc<TranscodeService>`.

- [ ] **Step 1: Add the field to AppState**

In `apps/server/src/state.rs`, add the import:

```rust
use crate::transcoding::TranscodeService;
```

Add the field to the struct, after `recommendation_cache`:

```rust
    pub transcoder: Arc<TranscodeService>,
```

Add a parameter to `AppState::new` after `mb_lookup_sender` (the function
already carries `#[allow(clippy::too_many_arguments)]`):

```rust
        transcoder: Arc<TranscodeService>,
```

And set it in the returned struct literal:

```rust
            transcoder,
```

- [ ] **Step 2: Build the service at startup**

In `apps/server/src/main.rs`, near the existing covers/search directory setup
(around the `covers_dir` lines), add:

```rust
    let transcodes_dir = std::path::PathBuf::from(&config.data_dir).join("transcodes");
    std::fs::create_dir_all(&transcodes_dir)?;

    let transcoder = std::sync::Arc::new(build_transcoder(
        transcodes_dir,
        config.transcode_concurrency,
    ));
```

with this helper defined near `bootstrap_admin` at the bottom of `main.rs`:

```rust
fn build_transcoder(
    root: std::path::PathBuf,
    concurrency: usize,
) -> transcoding::TranscodeService {
    transcoding::TranscodeService::new(
        root,
        std::sync::Arc::new(transcoding::FfmpegEncoder::new()),
        concurrency,
    )
}
```

Pass `transcoder.clone()` into the `AppState::new(...)` call, positionally
after `mb_lookup_sender`.

- [ ] **Step 3: Update the background task spawn**

Replace the existing spawn block in `main.rs`:

```rust
    let tasks_state = app_state.clone();
    let transcode_cache_max_bytes = config.transcode_cache_max_bytes;
    tokio::spawn(async move {
        initialize_background_tasks(tasks_state, transcode_cache_max_bytes).await;
    });
```

- [ ] **Step 4: Verify it compiles and the suite passes**

Run: `mise run check && mise run test`
Expected: clean check, all tests pass.

- [ ] **Step 5: Verify the server boots and creates the directory**

Run (with the dev database up via `mise run db:up`):

```bash
mise run dev:server
```

Expected: the server starts, and `$DATA_DIR/transcodes` now exists. Stop it
once confirmed.

---

## Task 8: `GET /api/transcode/profiles`

**Files:**
- Create: `apps/server/src/dto/response/transcode_response.rs`
- Create: `apps/server/src/handlers/transcode_handlers.rs`
- Create: `apps/server/src/routes/transcode_routes.rs`
- Modify: `apps/server/src/dto/response/mod.rs`
- Modify: `apps/server/src/handlers/mod.rs`
- Modify: `apps/server/src/routes/mod.rs`

**Interfaces:**
- Consumes: `TranscodeProfile` (Task 2).
- Produces: `TranscodeProfileResponse { id, label, extension, mime, bitrate_kbps, is_default }`
  and `GET /api/transcode/profiles -> Vec<TranscodeProfileResponse>`.

- [ ] **Step 1: Write the failing test**

Create `apps/server/src/dto/response/transcode_response.rs`:

```rust
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_profile_is_listed_exactly_once() {
        let all = TranscodeProfileResponse::all();
        assert_eq!(all.len(), TranscodeProfile::ALL.len());

        let mut ids: Vec<_> = all.iter().map(|p| p.id).collect();
        ids.dedup();
        assert_eq!(ids.len(), TranscodeProfile::ALL.len());
    }

    #[test]
    fn exactly_one_profile_is_marked_default() {
        let all = TranscodeProfileResponse::all();
        let defaults: Vec<_> = all.iter().filter(|p| p.is_default).collect();
        assert_eq!(defaults.len(), 1);
        assert_eq!(defaults[0].id, TranscodeProfile::Original);
    }

    #[test]
    fn encoded_profiles_expose_container_details_and_passthrough_does_not() {
        let all = TranscodeProfileResponse::all();
        let original = all.iter().find(|p| p.id == TranscodeProfile::Original).unwrap();
        assert_eq!(original.extension, None);
        assert_eq!(original.bitrate_kbps, None);

        let mp3 = all.iter().find(|p| p.id == TranscodeProfile::Mp3_320).unwrap();
        assert_eq!(mp3.extension.as_deref(), Some("mp3"));
        assert_eq!(mp3.mime.as_deref(), Some("audio/mpeg"));
        assert_eq!(mp3.bitrate_kbps, Some(320));
    }

    #[test]
    fn serializes_with_camel_case_field_names() {
        let all = TranscodeProfileResponse::all();
        let json = serde_json::to_string(&all).unwrap();
        assert!(json.contains("bitrateKbps"));
        assert!(json.contains("isDefault"));
        assert!(!json.contains("bitrate_kbps"));
    }
}
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cargo test -p amaterasu-server transcode_response`
Expected: FAIL — `cannot find type TranscodeProfileResponse in this scope`.

- [ ] **Step 3: Implement the DTO**

Prepend to `apps/server/src/dto/response/transcode_response.rs`:

```rust
use amaterasu_macros::api_type;
use serde::Serialize;

use crate::transcoding::TranscodeProfile;

#[api_type("response/transcode")]
#[derive(Debug, Serialize, Clone)]
pub struct TranscodeProfileResponse {
    pub id: TranscodeProfile,
    pub label: String,
    pub extension: Option<String>,
    pub mime: Option<String>,
    pub bitrate_kbps: Option<u32>,
    pub is_default: bool,
}

impl TranscodeProfileResponse {
    pub fn all() -> Vec<Self> {
        TranscodeProfile::ALL
            .into_iter()
            .map(|p| Self {
                id: p,
                label: p.label().to_string(),
                extension: p.extension().map(str::to_string),
                mime: p.mime().map(str::to_string),
                bitrate_kbps: p.bitrate_kbps(),
                is_default: p == TranscodeProfile::default(),
            })
            .collect()
    }
}
```

Add to `apps/server/src/dto/response/mod.rs`, in both alphabetical lists:

```rust
pub mod transcode_response;
pub use transcode_response::*;
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cargo test -p amaterasu-server transcode_response`
Expected: PASS, 4 tests.

- [ ] **Step 5: Add the handler and route**

Create `apps/server/src/handlers/transcode_handlers.rs`:

```rust
use axum::Json;

use crate::{
    auth::middleware::AuthUser, dto::response::TranscodeProfileResponse, error::AppResult,
};

/// Static table, but kept behind auth so the surface matches the rest of /api.
pub async fn get_profiles(_auth: AuthUser) -> AppResult<Json<Vec<TranscodeProfileResponse>>> {
    Ok(Json(TranscodeProfileResponse::all()))
}
```

Create `apps/server/src/routes/transcode_routes.rs`:

```rust
use axum::{routing::get, Router};

use crate::{handlers::transcode_handlers, state::AppState};

pub fn transcode_routes() -> Router<AppState> {
    Router::new().route(
        "/transcode/profiles",
        get(transcode_handlers::get_profiles),
    )
}
```

Add `pub mod transcode_handlers;` to `apps/server/src/handlers/mod.rs`.

In `apps/server/src/routes/mod.rs`: add `mod transcode_routes;` to the module
list, `use crate::routes::transcode_routes::transcode_routes;` to the imports,
and `.merge(transcode_routes())` to the `protected_routes` builder after
`.merge(tracks_routes())`.

- [ ] **Step 6: Verify the endpoint end to end**

Run: `mise run check && mise run test`, then with the server running and a
valid session cookie in `cookies.txt`:

```bash
curl -s -b cookies.txt http://localhost:8080/api/transcode/profiles | jq
```

Expected: three objects; `original` has `"isDefault": true`, null `extension`
and null `bitrateKbps`; `mp3-320` reports `"bitrateKbps": 320`.

---

## Task 9: `?profile=` on the streaming endpoint

**Files:**
- Create: `apps/server/src/dto/request/transcode_request.rs`
- Modify: `apps/server/src/dto/request/mod.rs`
- Modify: `apps/server/src/handlers/stream_handlers.rs`

**Interfaces:**
- Consumes: `TranscodeService::ensure` (Task 5), `TranscodeProfile` (Task 2).
- Produces: `ProfileQuery { profile: Option<String> }` with
  `ProfileQuery::resolve(&self) -> Result<TranscodeProfile, AppError>`, plus
  `tags_for(&Track, artist: Option<String>, album: Option<String>) -> TrackTags`
  and a `profile`-aware `etag_for`.

**Constraint:** with no `profile` parameter the response must be byte-identical
to today's, including the ETag. The existing tests in `stream_handlers.rs` must
pass unchanged.

**Deliberate deviation from the spec:** the design doc says cached entries being
immutable makes `Cache-Control: private, immutable` honest. That holds for the
*disk path* but not for the *URL* — `/stream?profile=mp3-320` is a stable URL
whose content legitimately changes when a track's metadata is edited. Marking it
`immutable` would pin stale tags in client caches indefinitely. Keep the existing
`private, no-cache` and let the ETag drive revalidation instead. What shipped:
the ETag is derived from the cache file's stem, i.e. the full cache key
`{audio_hash}-{metadata_fingerprint}-{profile}`, not just a `-{profile}` suffix
on its own — a plain slug suffix would collide (same audio, same profile,
different tags, same ETag) and hand out a false 304 for stale tags. Folding in
the fingerprint means a tag edit changes the ETag along with the cache entry,
so a stale client can never get a 304 for a representation it hasn't actually
seen.

- [ ] **Step 1: Write the failing tests**

Create `apps/server/src/dto/request/transcode_request.rs`:

```rust
use amaterasu_macros::api_type;
use serde::Deserialize;

use crate::{error::AppError, transcoding::TranscodeProfile};

#[api_type("request/transcode")]
#[derive(Debug, Deserialize, Default)]
pub struct ProfileQuery {
    #[serde(default)]
    pub profile: Option<String>,
}

impl ProfileQuery {
    /// An absent parameter means passthrough, preserving the endpoint's
    /// original behaviour. An unrecognised one is a client error rather than a
    /// silent fallback, so typos surface instead of quietly serving FLAC.
    pub fn resolve(&self) -> Result<TranscodeProfile, AppError> {
        match self.profile.as_deref() {
            None | Some("") => Ok(TranscodeProfile::default()),
            Some(raw) => raw
                .parse::<TranscodeProfile>()
                .map_err(|_| AppError::BadRequest(format!("unknown transcode profile: {raw}"))),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn absent_profile_resolves_to_original() {
        let q = ProfileQuery { profile: None };
        assert_eq!(q.resolve().unwrap(), TranscodeProfile::Original);
    }

    #[test]
    fn empty_profile_resolves_to_original() {
        let q = ProfileQuery { profile: Some(String::new()) };
        assert_eq!(q.resolve().unwrap(), TranscodeProfile::Original);
    }

    #[test]
    fn known_slugs_resolve() {
        let q = ProfileQuery { profile: Some("mp3-320".into()) };
        assert_eq!(q.resolve().unwrap(), TranscodeProfile::Mp3_320);
    }

    #[test]
    fn unknown_slug_is_a_bad_request_not_a_silent_fallback() {
        let q = ProfileQuery { profile: Some("mp3-1411".into()) };
        assert!(matches!(q.resolve(), Err(AppError::BadRequest(_))));
    }
}
```

Add to `apps/server/src/dto/request/mod.rs`:

```rust
pub mod transcode_request;
pub use transcode_request::*;
```

Then append these tests to the existing `mod tests` in
`apps/server/src/handlers/stream_handlers.rs`:

```rust
    #[test]
    fn etag_for_original_is_unchanged_from_the_pre_transcode_format() {
        let hash: Vec<u8> = (0u8..16).collect();
        let t = test_track(hash, None);
        // Byte-identical to what clients already have cached.
        assert_eq!(
            etag_for(&t, 999, TranscodeProfile::Original),
            "W/\"0001020304050607\""
        );
    }

    #[test]
    fn etag_differs_per_profile() {
        let hash: Vec<u8> = (0u8..16).collect();
        let t = test_track(hash, None);
        let original = etag_for(&t, 999, TranscodeProfile::Original);
        let mp3 = etag_for(&t, 999, TranscodeProfile::Mp3_320);
        let opus = etag_for(&t, 999, TranscodeProfile::Opus_128);

        assert_ne!(original, mp3);
        assert_ne!(mp3, opus);
    }

    #[test]
    fn mime_prefers_the_profile_container_over_the_source_extension() {
        assert_eq!(
            mime_for_profile("/music/song.flac", TranscodeProfile::Mp3_320),
            "audio/mpeg"
        );
        assert_eq!(
            mime_for_profile("/music/song.flac", TranscodeProfile::Original),
            "audio/flac"
        );
    }
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cargo test -p amaterasu-server transcode_request && cargo test -p amaterasu-server stream_handlers`
Expected: request DTO tests pass; stream handler tests FAIL — `this function
takes 2 arguments but 3 arguments were supplied`.

- [ ] **Step 3: Add the tag-context query**

Artist and album names live on joined rows, not on `Track`, so a small query is
needed. Add to `apps/server/src/repositories/track_repository.rs`:

```rust
/// Artist and album names for a track, used to tag transcoded output.
/// Both are optional because a track may be filed under neither.
#[derive(Debug, Clone, Default)]
pub struct TrackTagContext {
    pub artist_name: Option<String>,
    pub album_title: Option<String>,
}
```

and this method inside `impl TrackRepository`:

```rust
    pub async fn find_tag_context(
        executor: impl PgExecutor<'_>,
        id: Uuid,
    ) -> AppResult<TrackTagContext> {
        let row = sqlx::query!(
            r#"
            SELECT ar.name AS "artist_name?", al.title AS "album_title?"
            FROM tracks t
            LEFT JOIN artists ar ON ar.id = t.artist_id
            LEFT JOIN albums al ON al.id = t.album_id
            WHERE t.id = $1
            "#,
            id
        )
        .fetch_optional(executor)
        .await?;

        Ok(row
            .map(|r| TrackTagContext {
                artist_name: r.artist_name,
                album_title: r.album_title,
            })
            .unwrap_or_default())
    }
```

- [ ] **Step 4: Regenerate the sqlx offline cache**

This repository uses compile-time-checked `sqlx::query!` macros with a
committed offline cache at `apps/server/.sqlx` (159 entries), and the Docker
build runs with `SQLX_OFFLINE=true`. **A new query that is not in that cache
breaks the image build**, even though `cargo check` passes locally against a
live database.

With the dev database running (`mise run db:up`):

```bash
cd apps/server && cargo sqlx prepare -- -p amaterasu-server
```

Expected: a new `query-*.json` appears under `apps/server/.sqlx`. Verify the
offline path works:

Run: `mise run check:sqlx`
Expected: clean — this mirrors exactly what the Docker build does.

- [ ] **Step 5: Make ETag and MIME profile-aware**

In `apps/server/src/handlers/stream_handlers.rs`, change `etag_for` to take the
profile, and add `mime_for_profile` beside the existing `mime_for`:

```rust
fn etag_for(track: &Track, total: u64, profile: TranscodeProfile) -> String {
    // Passthrough keeps the historical format so existing client caches stay
    // valid across this upgrade.
    let suffix = if profile.is_passthrough() {
        String::new()
    } else {
        format!("-{}", profile.slug())
    };

    if track.audio_hash.len() >= 8 {
        let hex: String = track
            .audio_hash
            .iter()
            .take(8)
            .map(|b| format!("{:02x}", b))
            .collect();
        format!("W/\"{hex}{suffix}\"")
    } else {
        let mtime = track
            .file_modified_at
            .map(|t| t.timestamp())
            .unwrap_or_default();
        format!("W/\"{mtime}-{total}{suffix}\"")
    }
}

fn mime_for_profile(source_path: &str, profile: TranscodeProfile) -> &'static str {
    profile.mime().unwrap_or_else(|| mime_for(source_path))
}
```

Add the import at the top of the file:

```rust
use crate::{
    dto::request::ProfileQuery,
    repositories::track_repository::TrackTagContext,
    transcoding::{TrackTags, TranscodeProfile},
};
```

- [ ] **Step 6: Resolve the source path by profile in the handler**

Replace the opening of `stream_track` so it resolves a path first and leaves
the Range logic untouched:

```rust
pub async fn stream_track(
    State(state): State<AppState>,
    _auth: AuthUser,
    Path(id): Path<Uuid>,
    Query(query): Query<ProfileQuery>,
    headers: HeaderMap,
) -> AppResult<Response> {
    let profile = query.resolve()?;

    let track = TrackRepository::find_by_id(&state.db, id)
        .await?
        .ok_or(AppError::NotFound)?;

    let source = resolve_source(&state, &track, profile).await?;

    let mut file = tokio::fs::File::open(&source)
        .await
        .map_err(|_| AppError::NotFound)?;

    let total = file
        .metadata()
        .await
        .map_err(|e| AppError::Internal(anyhow::anyhow!(e)))?
        .len();

    let etag = etag_for(&track, total, profile);
    let last_modified = track.file_modified_at.map(format_http_date);

    if is_not_modified(&headers, &etag, track.file_modified_at) {
        return Ok(build_not_modified(&etag, last_modified.as_deref()));
    }

    let mime = mime_for_profile(&track.file_path, profile);
    // ...the remainder of the function is unchanged...
```

Add the shared resolver at the bottom of the file:

```rust
/// Maps a track plus profile onto a readable path: the library file itself for
/// passthrough, or a cache entry (encoding it first if absent).
pub(crate) async fn resolve_source(
    state: &AppState,
    track: &Track,
    profile: TranscodeProfile,
) -> AppResult<std::path::PathBuf> {
    if profile.is_passthrough() {
        return Ok(std::path::PathBuf::from(&track.file_path));
    }

    let context = TrackRepository::find_tag_context(&state.db, track.id).await?;
    let tags = tags_for(track, &context);

    state
        .transcoder
        .ensure(
            std::path::Path::new(&track.file_path),
            &track.audio_hash,
            &tags,
            profile,
        )
        .await
        .map_err(|e| AppError::Internal(anyhow::anyhow!(e)))
}

/// `track.date` is a `NaiveDate`; ffmpeg wants a string, and ISO-8601 is what
/// both ID3 and Vorbis comments expect.
pub(crate) fn tags_for(track: &Track, context: &TrackTagContext) -> TrackTags {
    TrackTags {
        title: Some(track.title.clone()),
        artist: context.artist_name.clone(),
        album: context.album_title.clone(),
        track_no: track.track_no,
        disc: track.disc,
        date: track.date.map(|d| d.to_string()),
    }
}
```

**Note on the cache key:** artist and album names feed `metadata_fingerprint`,
so renaming an artist correctly invalidates every cached transcode belonging to
it. That is the intended behaviour and the reason the fingerprint exists.

Add `Query` to the axum extract import at the top:

```rust
use axum::extract::{Path, Query, State};
```

- [ ] **Step 7: Run the tests**

Run: `cargo test -p amaterasu-server stream_handlers`
Expected: PASS — all pre-existing tests plus the 3 new ones.

- [ ] **Step 8: Verify passthrough is genuinely unchanged**

With the server running and a real track id:

```bash
curl -s -D- -o /dev/null -b cookies.txt "http://localhost:8080/api/tracks/$TRACK_ID/stream"
curl -s -D- -o /dev/null -b cookies.txt "http://localhost:8080/api/tracks/$TRACK_ID/stream?profile=mp3-320"
curl -s -D- -o /dev/null -b cookies.txt -H "Range: bytes=0-1023" "http://localhost:8080/api/tracks/$TRACK_ID/stream?profile=mp3-320"
```

Expected: the first returns the original `Content-Type` and the original ETag
format. The second returns `audio/mpeg` and a `-mp3-320` ETag suffix, and takes
noticeably longer on first call, then is fast. The third returns `206` with a
`Content-Range` header. Confirm a cache file appeared under
`$DATA_DIR/transcodes/`.

- [ ] **Step 9: Verify an unknown profile is rejected**

```bash
curl -s -b cookies.txt "http://localhost:8080/api/tracks/$TRACK_ID/stream?profile=bogus"
```

Expected: HTTP 400 with `{"error":"unknown transcode profile: bogus"}`.

---

## Task 10: `GET /api/tracks/{id}/download`

**Files:**
- Modify: `apps/server/src/handlers/stream_handlers.rs`
- Modify: `apps/server/src/routes/track_routes.rs`
- Modify: `README.md`

**Interfaces:**
- Consumes: `resolve_source`, `tags_for` (Task 9); `TrackRepository`.
- Produces: `download_track` handler and
  `content_disposition_filename(title: &str, artist: Option<&str>, track_no: Option<i32>, ext: &str) -> String`.

- [ ] **Step 1: Write the failing tests**

Append to the `mod tests` in `apps/server/src/handlers/stream_handlers.rs`:

```rust
    #[test]
    fn download_filename_is_numbered_and_attributed() {
        assert_eq!(
            content_disposition_filename("Blue Monday", Some("New Order"), Some(3), "mp3"),
            "03 - New Order - Blue Monday.mp3"
        );
    }

    #[test]
    fn download_filename_omits_absent_parts() {
        assert_eq!(
            content_disposition_filename("Untitled", None, None, "opus"),
            "Untitled.opus"
        );
    }

    #[test]
    fn download_filename_strips_path_separators_and_control_characters() {
        let name = content_disposition_filename("a/b\\c:d\"e", None, None, "mp3");
        assert!(!name.contains('/'));
        assert!(!name.contains('\\'));
        assert!(!name.contains(':'));
        assert!(!name.contains('"'));
    }

    #[test]
    fn download_filename_collapses_whitespace_and_trims() {
        assert_eq!(
            content_disposition_filename("  spaced   out  ", None, None, "mp3"),
            "spaced out.mp3"
        );
    }

    #[test]
    fn download_filename_never_returns_an_empty_stem() {
        assert_eq!(content_disposition_filename("///", None, None, "mp3"), "track.mp3");
    }
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cargo test -p amaterasu-server stream_handlers::tests::download`
Expected: FAIL — `cannot find function content_disposition_filename`.

- [ ] **Step 3: Implement the filename builder**

Add to `apps/server/src/handlers/stream_handlers.rs`:

```rust
/// Builds a human-friendly, filesystem-safe filename for the download.
///
/// The value is also embedded in a `Content-Disposition` header, so quotes and
/// control characters have to go: a stray `"` would terminate the header's
/// quoted string and let the rest be reinterpreted.
fn content_disposition_filename(
    title: &str,
    artist: Option<&str>,
    track_no: Option<i32>,
    ext: &str,
) -> String {
    let mut parts: Vec<String> = Vec::new();
    if let Some(n) = track_no {
        parts.push(format!("{n:02}"));
    }
    if let Some(a) = artist {
        let a = sanitize_filename_part(a);
        if !a.is_empty() {
            parts.push(a);
        }
    }
    let title = sanitize_filename_part(title);
    if !title.is_empty() {
        parts.push(title);
    }

    let stem = parts.join(" - ");
    let stem = if stem.trim().is_empty() {
        "track".to_string()
    } else {
        stem
    };
    format!("{stem}.{ext}")
}

fn sanitize_filename_part(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => ' ',
            c if c.is_control() => ' ',
            c => c,
        })
        .collect();

    cleaned.split_whitespace().collect::<Vec<_>>().join(" ")
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cargo test -p amaterasu-server stream_handlers::tests::download`
Expected: PASS, 5 tests.

- [ ] **Step 5: Implement the download handler**

Add to `apps/server/src/handlers/stream_handlers.rs`:

```rust
/// Serves a fully-tagged file for offline storage.
///
/// Unlike `/stream` this defaults to a real encode rather than passthrough
/// only when asked: the client chooses, and `Original` still yields the source
/// file so a lossless download stays possible.
pub async fn download_track(
    State(state): State<AppState>,
    _auth: AuthUser,
    Path(id): Path<Uuid>,
    Query(query): Query<ProfileQuery>,
    headers: HeaderMap,
) -> AppResult<Response> {
    let profile = query.resolve()?;

    let track = TrackRepository::find_by_id(&state.db, id)
        .await?
        .ok_or(AppError::NotFound)?;

    let source = resolve_source(&state, &track, profile).await?;

    let mut file = tokio::fs::File::open(&source)
        .await
        .map_err(|_| AppError::NotFound)?;
    let total = file
        .metadata()
        .await
        .map_err(|e| AppError::Internal(anyhow::anyhow!(e)))?
        .len();

    let etag = etag_for(&track, total, profile);
    let last_modified = track.file_modified_at.map(format_http_date);
    let mime = mime_for_profile(&track.file_path, profile);

    let ext = profile.extension().unwrap_or_else(|| {
        track
            .file_path
            .rsplit_once('.')
            .map(|(_, e)| e)
            .unwrap_or("audio")
    });
    // The same context that tagged the file also names it, so the download's
    // filename matches its embedded metadata.
    let context = TrackRepository::find_tag_context(&state.db, track.id).await?;
    let filename = content_disposition_filename(
        &track.title,
        context.artist_name.as_deref(),
        track.track_no,
        ext,
    );

    let common = CommonHeaders {
        mime,
        etag: &etag,
        last_modified: last_modified.as_deref(),
    };

    // Range support matters here too: an interrupted download resumes instead
    // of restarting, which is the difference between usable and not on mobile.
    let mut response = if let Some(range_header) =
        headers.get(header::RANGE).and_then(|h| h.to_str().ok())
    {
        match parse_range(range_header, total) {
            Ok((start, end, total)) => {
                file.seek(SeekFrom::Start(start))
                    .await
                    .map_err(|e| AppError::Internal(anyhow::anyhow!(e)))?;
                let len = end - start + 1;
                let body = Body::from_stream(ReaderStream::new(file.take(len)));
                build_partial(body, start, end, total, len, common)
            }
            Err(RangeError::NotSatisfiable) => build_range_not_satisfiable(total),
            Err(RangeError::Malformed) => return Err(AppError::InvalidRangeHeader),
        }
    } else {
        build_full(Body::from_stream(ReaderStream::new(file)), total, common)
    };

    response.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        header_val(format!("attachment; filename=\"{filename}\"")),
    );

    Ok(response)
}
```

- [ ] **Step 6: Register the route**

In `apps/server/src/routes/track_routes.rs`, add after the `stream` route:

```rust
        .route(
            "/tracks/{id}/download",
            get(stream_handlers::download_track),
        )
```

- [ ] **Step 7: Run the full suite**

Run: `mise run check && mise run test`
Expected: clean check, all tests pass, `mise run lint` satisfied.

- [ ] **Step 8: Verify the endpoint by hand**

```bash
curl -s -D- -o /tmp/dl.mp3 -b cookies.txt \
  "http://localhost:8080/api/tracks/$TRACK_ID/download?profile=mp3-320"
ffprobe -hide_banner /tmp/dl.mp3
```

Expected: a `Content-Disposition: attachment; filename="..."` header; ffprobe
reports an MP3 stream near 320kbps and shows the title/track tags. Then verify
resume works:

```bash
curl -s -D- -o /dev/null -b cookies.txt -H "Range: bytes=100-199" \
  "http://localhost:8080/api/tracks/$TRACK_ID/download?profile=mp3-320"
```

Expected: `206 Partial Content` with `Content-Length: 100`.

- [ ] **Step 9: Document the new environment variables**

In `README.md`, add two rows to the environment variables table:

| Variable | Description | Default |
|----------|-------------|---------|
| `TRANSCODE_CONCURRENCY` | Maximum simultaneous ffmpeg transcodes | half the CPU count |
| `TRANSCODE_CACHE_MAX_GB` | Size cap for the transcoded-audio cache in `/data` | `10` |

Also add a `/data` note to the volumes table — it now holds transcodes as well
as covers, search index and logs.

- [ ] **Step 10: Final verification**

Run: `mise run format && mise run check && mise run test`
Expected: everything clean. Report the diff for review; **do not commit.**

---

## Verification Checklist

Run before declaring P3 done:

- [ ] `mise run check` — clean
- [ ] `mise run test` — all pass
- [ ] `mise run lint` — DTO naming satisfied
- [ ] `mise run check:sqlx` — offline cache resolves (this is what the Docker build uses)
- [ ] `cargo test -p amaterasu-server transcoding -- --ignored` — real ffmpeg encodes succeed
- [ ] `/stream` with no `profile` returns the pre-change ETag format
- [ ] `/stream?profile=mp3-320` honours `Range` and returns `206`
- [ ] A second request for the same track+profile is served from cache
- [ ] Downloading a 12-track album spawns at most `TRANSCODE_CONCURRENCY` ffmpeg
      processes (watch with `pgrep -c ffmpeg` during the download)
- [ ] Editing a track's title changes which cache entry is served
- [ ] `docker build .` succeeds and the image reports `libmp3lame` and `libopus`
