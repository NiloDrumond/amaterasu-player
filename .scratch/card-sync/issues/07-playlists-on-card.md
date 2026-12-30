# 07: Playlists land on the Card as M3U

**What to build:** An M3U writer driven by the Player model's playlist style (location, `.m3u`/`.m3u8`, separator, relative base, BOM; default root, `.m3u`, `/`, root-relative, no BOM, `#EXTM3U` and `#EXTINF:<seconds>,<artist> - <title>`), wired into the engine's last phase. Playlists are written in order, include only tracks now on the Card (omitted ones listed in the report), are rewritten when contents or order change, and deleted when they leave the selection. The manifest tracks playlist files too, so foreign `.m3u` files are untouched. Warn when a playlist exceeds the model's entry limit, if one is set. Source: `spec.md`, "Card layout", "Sync semantics"; user stories 44–50.

**Blocked by:** 06

**Status:** resolved

- [x] The playlist scenarios in the spec's Seam 1 list are tests (in order, rewritten on reorder, deleted on removal, omitting failed tracks)
- [x] Changing the style setting changes location, extension, separator and BOM, without code changes
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

- M3U writer in `apps/sync/src/m3u.rs`; the engine writes and deletes playlists last (atomic via `.amaterasu/tmp/`), lists only tracks the manifest holds, and reports `omitted`, `failed_playlists` and `long_playlists` (entry limit, also on a dry run). Tests: `apps/sync/tests/playlists.rs`.
- A playlist is also rewritten when one of its tracks moves or is replaced (its path or `#EXTINF` label changed), or when the style it was written in changes (the manifest records it).
- Style is configuration: add `"playlistStyle"` to `.amaterasu/card.json` with any of `location`, `extension`, `separator`, `relativeBase` (`cardRoot`/`playlistFolder`), `bom`, `entryLimit` (`0` = none). Absent keys keep the model's value; the next sync moves or rewrites every playlist.
- `#EXTINF` uses the listing's new optional `artist`/`title`, falling back to the file name. Lines end in `\n`; line endings are not part of the style yet.
