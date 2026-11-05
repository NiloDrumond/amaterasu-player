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
