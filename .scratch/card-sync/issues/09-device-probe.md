# 09: Probe the Echo Nano's M3U rules

**What to build:** With a real Echo Nano on firmware V2.0.0 or later, write a handful of test playlists to its card and record which ones it lists and plays: root vs `Playlists/`; `.m3u` vs `.m3u8`; root-relative vs playlist-relative vs `../` paths; `/` vs `\`; ASCII vs non-ASCII names; with and without BOM; a 1,000-entry list. Also check whether `.m3u` files count toward the 8,192-track limit. Record results here and set the `echo-nano` playlist style defaults to match. Source: `spec.md`, "Further Notes", "Research findings".

**Blocked by:** None (can start immediately); the defaults change lands after 07

**Status:** ready-for-human

- [ ] Each variant's result is recorded
- [ ] The `echo-nano` playlist style defaults and entry limit match the findings

## Comments

- To try a variant without a code change, set `"playlistStyle"` in the Card's `.amaterasu/card.json` (for example `{ "location": "Playlists", "extension": "m3u8", "separator": "\\", "relativeBase": "playlistFolder", "bom": true }`) and re-run the sync: it moves or rewrites every playlist. The defaults live in `PlayerModel::echo_nano()` (`apps/sync/src/model.rs`).
