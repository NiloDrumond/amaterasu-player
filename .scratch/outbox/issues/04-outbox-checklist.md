# 04: Walk the Outbox checklist

**What to build:** Write `docs/outbox-checklist.md`, in the shape of `docs/offline-playback-checklist.md`, and walk it in a browser against the built image with a real outage. Update `docs/offline-playback-plan.md`'s "no outbox" note to point here if it would mislead, and close P5 in `docs/android-app-design.md` once this and the Downloads view checklist are done.

**Blocked by:** 01, 02, 03, and `.scratch/downloads-view/issues/09-downloads-view-checklist.md`

**Status:** ready-for-agent

- [ ] The checklist has a row for each browser criterion in tickets 01 to 03
- [ ] A lost response is simulated by dropping an answer at a proxy, and the play counts once
- [ ] A replay for a deleted track and for a deleted album leaves the rest of the outbox moving
- [ ] An expired session keeps its entries, and signing in again sends them
- [ ] A second account signing in sends none of the first account's entries
- [ ] An idle app with an empty outbox sends no extra requests
- [ ] Defects found are recorded with a status
- [ ] P5 is marked done in `docs/android-app-design.md`
