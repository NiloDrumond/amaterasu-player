# 03: A content version per track and profile

**What to build:** A function that gives, for a track and a profile, a string that changes exactly when the bytes `GET /api/tracks/{id}/download?profile=…` returns would change. For encoded profiles it is the transcode cache key (audio hash + metadata fingerprint, now including album artist, genre and cover identity from ticket 01, + profile). For `Original` it is the passthrough ETag basis used by `etag_for`. Also an estimated-bytes function from duration and the profile's bitrate (and, for `Original`, the file size). Share code with the existing download path rather than duplicating it. Source: `spec.md`, "Server: content version"; user stories 21, 53.

**Blocked by:** 01

**Status:** resolved

- [x] The version equals the derivation the download path uses, so the two cannot drift (one shared function, unit tested)
- [x] The version changes with audio, any tag, cover or profile, and not otherwise
- [x] Estimated bytes are unit tested for each profile
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

`crate::transcoding::version`: `content_version(track, tags, profile, file_size)`, `passthrough_version(track, file_size)` and `estimated_bytes(track, profile)`. Encoded versions are `cache::encoded_key`, which `TranscodeService::ensure` now uses to name its cache entries (a test checks the served file's stem equals the version); `Original` is `passthrough_version`, which `etag_for` now wraps. Estimates for encoded profiles add a fixed allowance (256 KiB for MP3 ID3 and cover, 16 KiB for Opus), on top of the tool's safety margin. The module carries `#[allow(dead_code)]` until ticket 04 calls it.
- Review fix: `passthrough_version(track)` takes the size for the `{mtime}-{size}` fallback from `tracks.file_size_bytes`, for both `etag_for` and the Card Listing. Before, the download used the size it got from stat and the listing used the row's size. `content_version` lost its `file_size` parameter.
