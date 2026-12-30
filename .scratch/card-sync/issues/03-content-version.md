# 03: A content version per track and profile

**What to build:** A function that gives, for a track and a profile, a string that changes exactly when the bytes `GET /api/tracks/{id}/download?profile=…` returns would change. For encoded profiles it is the transcode cache key (audio hash + metadata fingerprint, now including album artist, genre and cover identity from ticket 01, + profile). For `Original` it is the passthrough ETag basis used by `etag_for`. Also an estimated-bytes function from duration and the profile's bitrate (and, for `Original`, the file size). Share code with the existing download path rather than duplicating it. Source: `spec.md`, "Server: content version"; user stories 21, 53.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] The version equals the derivation the download path uses, so the two cannot drift (one shared function, unit tested)
- [ ] The version changes with audio, any tag, cover or profile, and not otherwise
- [ ] Estimated bytes are unit tested for each profile
- [ ] `mise run check` is at 0 errors and 0 warnings

## Comments
