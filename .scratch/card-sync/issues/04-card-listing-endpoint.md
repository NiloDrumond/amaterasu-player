# 04: The Card Listing endpoint

**What to build:** An authenticated `POST` under the API (for example `/api/card-listing`) that takes `{ profile, model, selection: [{ kind, id? }] }` and returns the Card Listing for the calling Account: `{ instanceId, profile, tracks: [{ trackId, path, version, durationMs, estimatedBytes }], playlists: [{ playlistId, name, fileName, trackIds }], missingEntries: [{ kind, id }] }`. Entries resolve by id: collections and dynamic playlists through the existing filter compiler, manual playlists in order, favourites from the favourites repository, albums and artists by id. Tracks are de-duplicated and soft-deleted tracks excluded; a playlist's tracks are in the listing even if their albums are not selected. Paths come from ticket 02 applied over the whole listing, versions and sizes from ticket 03. Profiles accepted: `mp3-320` and `original`. Source: `spec.md`, "Server: new Card Listing endpoint" and "API contract sketch"; user stories 7–10, 13–16, 22, 51, 52.

**Blocked by:** 02, 03

**Status:** resolved

- [x] Request and response DTOs follow the repo's DTO conventions (`tools/dto-lint`, ts-rs)
- [x] Missing or foreign-Account entries are reported in `missingEntries`, not errors
- [x] A track selected by several entries appears once
- [x] The pure assembly step (resolved entries → listing) is unit tested; queries are smoke-tested against a dev Server, as the spec allows
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

- Built `POST /api/card-listing` (`handlers/card_handlers.rs`), with the pure assembly in `card/listing.rs` (`assemble_listing`, unit tested). DTOs are `CardListingParams`, `SelectionEntry` and `SelectionKind` (`dto/request/card_request.rs`), plus `CardListingResponse`, `ListedTrackResponse` and `ListedPlaylistResponse` (`dto/response/card_response.rs`). `model` is optional and defaults to `echo-nano`. Any other profile (including `opus-128`), an unknown model, or a non-favourites entry without an id gets a 400.
- Two fields beyond the contract sketch, for tickets 07 and 08: each track carries `artist` and `title` (the tags the file is written with) for `#EXTINF`, and `entries`, the ascending indices of the selection entries that resolved it, so a refusal can name the largest entries. Client types in `apps/sync/src/listing.rs` match.
- `fileName` is a stem without extension. It is capped with room for `.m3u8` and then stripped.
- An artist entry takes tracks the artist performs and tracks on the artist's albums. A collection takes live tracks of the albums its filter matches. Favourites are listed oldest first. Resolving a dynamic playlist refreshes its cached counts, as viewing it does.
- Smoke-tested against a dev Server (throwaway Postgres, 3 generated FLACs). Collection, playlist, favourites, album, artist and a missing album gave 3 de-duplicated tracks. The playlist kept its order, and the missing album was reported. The `mp3-320` version equals the download's ETag. A soft-deleted track left both `tracks` and the playlist. A second Account saw the first one's playlist and collection as `missingEntries`. Opus, an id-less album and an unauthenticated call got 400, 400 and 401.
