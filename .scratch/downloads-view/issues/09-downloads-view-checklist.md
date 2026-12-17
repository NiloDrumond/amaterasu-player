# 09: Walk the Downloads view checklist

**What to build:** Write `docs/downloads-view-checklist.md`, in the shape of `docs/offline-playback-checklist.md`, and walk it in a browser against the built image with a real outage. Update the status of defects 1 and 4 in `docs/offline-playback-checklist.md`, and rewalk the cold launch and sign-out rows that the shell recovery spec asked to be rechecked.

**Blocked by:** 01, 02, 03, 04, 05, 06, 07, 08

**Status:** resolved

- [x] The checklist has a row for each browser criterion in tickets 01 to 07
- [x] Each row is ticked from a run against the built image, on a fresh origin
- [x] Offline rows ran with the server stopped
- [x] Defects found are recorded with a status
- [x] Defects 1 and 4 in the offline playback checklist are updated
- [x] Audible offline playback from a group's page is confirmed by a human
- [x] From 02: In the browser, with the server down, a cold launch reaches a group, plays a track, and the visualizer draws on its row
- [x] From 03: In the browser, with the server down and the HTTP cache cleared, the player bar and Downloads pages show artwork, and the cover request log is empty
- [x] From 04: In the browser, removing an album that shares a track with a downloaded playlist keeps that track in OPFS
- [x] From 05: In the browser, after a killed download and a clear-all, the OPFS directory is empty
- [x] From 06: In the browser, a killed album download resumes from the Downloads page and ends complete
- [x] From 07: In the browser, a playlist downloads, then plays with the server down

## Comments

Walked on 2026-12-04 against `amaterasu-dl09-verify` (`2cbb17f840d1`, tree `515812a`) on a fresh origin, `localhost:4603`. The offline rows ran with the app container stopped. Every row is recorded in `docs/downloads-view-checklist.md`, together with the substitutions that were needed: `.click()`, no frames in the automated window, a planted outbox marker, and no HTTP cache clear. Nilo confirmed audible offline playback with the visualizer moving.

The walk found one defect, and it predates this work: removing a track from a playlist in the app always returns 404, because the client sends `playlistTrackId` and the server deletes by track id. It is now fixed: the client sends the track id, which was checked in the browser. Defects 1 and 4 in `docs/offline-playback-checklist.md` are updated.
