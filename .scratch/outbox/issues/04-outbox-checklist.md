# 04: Walk the Outbox checklist

**What to build:** Write `docs/outbox-checklist.md`, in the shape of `docs/offline-playback-checklist.md`, and walk it in a browser against the built image with a real outage. Update `docs/offline-playback-plan.md`'s "no outbox" note to point here if it would mislead, and close P5 in `docs/android-app-design.md` once this and the Downloads view checklist are done.

**Blocked by:** 01, 02, 03, and `.scratch/downloads-view/issues/09-downloads-view-checklist.md`

**Status:** resolved

- [x] The checklist has a row for each browser criterion in tickets 01 to 03
- [x] A lost response is simulated by dropping an answer at a proxy, and the play counts once
- [x] A replay for a deleted track and for a deleted album leaves the rest of the outbox moving
- [x] An expired session keeps its entries, and signing in again sends them
- [x] A second account signing in sends none of the first account's entries
- [x] An idle app with an empty outbox sends no extra requests
- [x] Defects found are recorded with a status
- [x] P5 is marked done in `docs/android-app-design.md`

## Comments

**2026-12-04, walk.** Walked in `docs/outbox-checklist.md` against image `bac2253dfbcb`, built from `3daf4c2`, with two throwaway accounts, a real outage, and a local proxy that drops a scrobble's answer. Every row was seen. One defect is open: a 502 from a proxy in front of a dead server is not queued, so the play is lost and a favourite reverts. The spec rules this out of scope, but the image's own nginx answers 502, so it needs a decision.
