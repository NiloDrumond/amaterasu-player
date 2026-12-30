# 04: The Card Listing endpoint

**What to build:** An authenticated `POST` under the API (for example `/api/card-listing`) that takes `{ profile, model, selection: [{ kind, id? }] }` and returns the Card Listing for the calling Account: `{ instanceId, profile, tracks: [{ trackId, path, version, durationMs, estimatedBytes }], playlists: [{ playlistId, name, fileName, trackIds }], missingEntries: [{ kind, id }] }`. Entries resolve by id: collections and dynamic playlists through the existing filter compiler, manual playlists in order, favourites from the favourites repository, albums and artists by id. Tracks are de-duplicated and soft-deleted tracks excluded; a playlist's tracks are in the listing even if their albums are not selected. Paths come from ticket 02 applied over the whole listing, versions and sizes from ticket 03. Profiles accepted: `mp3-320` and `original`. Source: `spec.md`, "Server: new Card Listing endpoint" and "API contract sketch"; user stories 7–10, 13–16, 22, 51, 52.

**Blocked by:** 02, 03

**Status:** ready-for-agent

- [ ] Request and response DTOs follow the repo's DTO conventions (`tools/dto-lint`, ts-rs)
- [ ] Missing or foreign-Account entries are reported in `missingEntries`, not errors
- [ ] A track selected by several entries appears once
- [ ] The pure assembly step (resolved entries → listing) is unit tested; queries are smoke-tested against a dev Server, as the spec allows
- [ ] `mise run check` is at 0 errors and 0 warnings

## Comments
