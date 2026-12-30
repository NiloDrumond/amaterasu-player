# 02: The server builds card paths

**What to build:** A pure server-side module that turns each track's tag context (album artist, album, year, disc, track number, title, artist) plus the `echo-nano` Player model's path rules into a relative card path `Music/<Album Artist>/<Album (Year)>/<DD-TT - Title>.mp3` (extension from the profile). It sanitises for FAT32/exFAT (no `<>:"/\|?*` or control chars, no trailing dots or spaces, reserved names), caps each component and the total length on UTF-8-safe boundaries, falls back for missing tags, and resolves collisions over a whole listing, case-insensitively, by a short track-id suffix so the result is stable across calls and input orders. It also cleans and de-duplicates playlist file names. Source: `spec.md`, "Server: card path builder" and "Card layout"; user stories 25, 26, 27, 48, 52.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Unit tests cover forbidden characters, trailing dots/spaces, reserved names, length caps, missing tags and non-ASCII titles
- [ ] Two tracks differing only by case get distinct paths, and the same input in another order gives the same paths
- [ ] Playlist file names are cleaned and made unique the same way
- [ ] `mise run check` is at 0 errors and 0 warnings

## Comments
