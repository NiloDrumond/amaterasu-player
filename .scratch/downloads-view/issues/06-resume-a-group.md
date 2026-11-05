# 06: A partly downloaded group can be resumed

**What to build:** A partly downloaded album can be resumed from the Downloads pages. Resume asks the server for the album's current tracks, enqueues what is missing, and saves the group's new `trackIds`. Nothing resumes automatically. Source: `spec.md`, "Resume and playlist update".

The server is needed because a track never fetched has no snapshot on the device, so the action is disabled offline. An album that answers 404 cannot resume: its group stays, keeps playing, and offers removal only. A track that left the album goes through ticket 04's removal rule.

**Blocked by:** 04

**Status:** ready-for-agent

- [ ] Only missing tracks are fetched
- [ ] A track that left `trackIds` goes through the removal rule
- [ ] A 404 leaves the group intact and offers removal only
- [ ] An outage changes nothing and reports the failure
- [ ] The action is disabled offline and hidden on a complete group
- [ ] In the browser, a killed album download resumes from the Downloads page and ends complete
- [ ] `mise run check` is at 0 errors and 0 warnings
