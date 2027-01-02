# 02: The server builds card paths

**What to build:** A pure server-side module that turns each track's tag context (album artist, album, year, disc, track number, title, artist) plus the `echo-nano` Player model's path rules into a relative card path `Music/<Album Artist>/<Album (Year)>/<DD-TT - Title>.mp3` (extension from the profile). It sanitises for FAT32/exFAT (no `<>:"/\|?*` or control chars, no trailing dots or spaces, reserved names), caps each component and the total length on UTF-8-safe boundaries, falls back for missing tags, and resolves collisions over a whole listing, case-insensitively, by a short track-id suffix so the result is stable across calls and input orders. It also cleans and de-duplicates playlist file names. Source: `spec.md`, "Server: card path builder" and "Card layout"; user stories 25, 26, 27, 48, 52.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Unit tests cover forbidden characters, trailing dots/spaces, reserved names, length caps, missing tags and non-ASCII titles
- [x] Two tracks differing only by case get distinct paths, and the same input in another order gives the same paths
- [x] Playlist file names are cleaned and made unique the same way
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

- Built as `apps/server/src/card/` (`paths.rs`, `player_model.rs`): `card_paths(&[TrackPathInput], &PathRules) -> HashMap<Uuid, String>` and `playlist_file_names(&[(Uuid, &str)], &PathRules, ext)`, with `PlayerModel::EchoNano.path_rules()` (root `Music`, 96-byte component cap, 240-byte path cap). Missing tags fall back to track artist, then `Unknown Artist` / `Unknown Album` / `Untitled`, disc 01, track 00. Folders that differ only by case take the lowest track id's spelling; colliding file names keep the lowest id bare and suffix the rest with ` ~<8 hex of the id>` (growing if needed). The module is `#[allow(dead_code, unused_imports)]` in `main.rs` until ticket 04 wires it up.
- Local build note: the system FFmpeg (9.x) is newer than `ffmpeg-next` 8.1 supports, so a fresh `target/` fails to build; this worktree reused a copy of the main checkout's `target/debug`.
