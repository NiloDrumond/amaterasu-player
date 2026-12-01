# 02: A group's page plays with no server

**What to build:** `/downloads/[groupId]` shows the tracks of a Download Group, or the Singles, that are on the device, using the existing track list. It renders from snapshots alone, and playing from it works with the server down, with the visualizer on the playing row. Source: `spec.md`, "Routes and placement", "Group state" and "Playback origin".

Playing from an album group sets the album as the origin, a playlist group the playlist, and Singles none. A track that was never fetched has no snapshot, so the page lists only tracks on the device.

This closes open defect 1 in `docs/offline-playback-checklist.md`.

**Blocked by:** 01

**Status:** resolved

- [x] The page lists a group's stored tracks in the group's order
- [x] The Singles id can never collide with a group id
- [x] An unknown group id shows a not-found state, without calling the server
- [x] Playing sets the origin for album, playlist and Singles
- [ ] In the browser, with the server down, a cold launch reaches a group, plays a track, and the visualizer draws on its row
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

Implemented. `readGroup` in `offline-library.ts` reads one group, or the Singles, from the store alone and gives its stored tracks in the group's order with the play origin taken from the group id. `/downloads/[groupId]` has no `load`, so it never calls the server, and plays through the existing track table, whose title cell draws the visualizer. The Singles go by `singles`, which has no `album:` or `playlist:` prefix, so it can never be a group's id. The rows on `/downloads` now link to these pages.

Seams were picked by the implementing agent without a confirmation round: `readGroup` against `MemoryOfflineStore`. The page itself has no unit test.

The browser row is still open. Claude in Chrome was not connected when this was built, so nothing was walked against a built image. For the same reason, open defect 1 in `docs/offline-playback-checklist.md` stays open until that walk is done.

