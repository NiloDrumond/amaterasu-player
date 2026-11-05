# 02: A group's page plays with no server

**What to build:** `/downloads/[groupId]` shows the tracks of a Download Group, or the Singles, that are on the device, using the existing track list. It renders from snapshots alone, and playing from it works with the server down, with the visualizer on the playing row. Source: `spec.md`, "Routes and placement", "Group state" and "Playback origin".

Playing from an album group sets the album as the origin, a playlist group the playlist, and Singles none. A track that was never fetched has no snapshot, so the page lists only tracks on the device.

This closes open defect 1 in `docs/offline-playback-checklist.md`.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] The page lists a group's stored tracks in the group's order
- [ ] The Singles id can never collide with a group id
- [ ] An unknown group id shows a not-found state, without calling the server
- [ ] Playing sets the origin for album, playlist and Singles
- [ ] In the browser, with the server down, a cold launch reaches a group, plays a track, and the visualizer draws on its row
- [ ] `mise run check` is at 0 errors and 0 warnings
