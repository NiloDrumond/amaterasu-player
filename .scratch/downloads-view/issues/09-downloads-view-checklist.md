# 09: Walk the Downloads view checklist

**What to build:** Write `docs/downloads-view-checklist.md`, in the shape of `docs/offline-playback-checklist.md`, and walk it in a browser against the built image with a real outage. Update the status of defects 1 and 4 in `docs/offline-playback-checklist.md`, and rewalk the cold launch and sign-out rows that the shell recovery spec asked to be rechecked.

**Blocked by:** 01, 02, 03, 04, 05, 06, 07, 08

**Status:** ready-for-agent

- [ ] The checklist has a row for each browser criterion in tickets 01 to 07
- [ ] Each row is ticked from a run against the built image, on a fresh origin
- [ ] Offline rows ran with the server stopped
- [ ] Defects found are recorded with a status
- [ ] Defects 1 and 4 in the offline playback checklist are updated
- [ ] Audible offline playback from a group's page is confirmed by a human
- [ ] From 02: In the browser, with the server down, a cold launch reaches a group, plays a track, and the visualizer draws on its row
- [ ] From 03: In the browser, with the server down and the HTTP cache cleared, the player bar and Downloads pages show artwork, and the cover request log is empty
- [ ] From 04: In the browser, removing an album that shares a track with a downloaded playlist keeps that track in OPFS
- [ ] From 05: In the browser, after a killed download and a clear-all, the OPFS directory is empty
- [ ] From 06: In the browser, a killed album download resumes from the Downloads page and ends complete
- [ ] From 07: In the browser, a playlist downloads, then plays with the server down
