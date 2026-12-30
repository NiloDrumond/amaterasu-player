# 07: Playlists land on the Card as M3U

**What to build:** An M3U writer driven by the Player model's playlist style (location, `.m3u`/`.m3u8`, separator, relative base, BOM; default root, `.m3u`, `/`, root-relative, no BOM, `#EXTM3U` and `#EXTINF:<seconds>,<artist> - <title>`), wired into the engine's last phase. Playlists are written in order, include only tracks now on the Card (omitted ones listed in the report), are rewritten when contents or order change, and deleted when they leave the selection. The manifest tracks playlist files too, so foreign `.m3u` files are untouched. Warn when a playlist exceeds the model's entry limit, if one is set. Source: `spec.md`, "Card layout", "Sync semantics"; user stories 44–50.

**Blocked by:** 06

**Status:** ready-for-agent

- [ ] The playlist scenarios in the spec's Seam 1 list are tests (in order, rewritten on reorder, deleted on removal, omitting failed tracks)
- [ ] Changing the style setting changes location, extension, separator and BOM, without code changes
- [ ] `mise run check` is at 0 errors and 0 warnings

## Comments
