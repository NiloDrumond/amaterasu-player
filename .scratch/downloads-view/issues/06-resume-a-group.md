# 06: A partly downloaded group can be resumed

**What to build:** A partly downloaded album can be resumed from the Downloads pages. Resume asks the server for the album's current tracks, enqueues what is missing, and saves the group's new `trackIds`. Nothing resumes automatically. Source: `spec.md`, "Resume and playlist update".

The server is needed because a track never fetched has no snapshot on the device, so the action is disabled offline. An album that answers 404 cannot resume: its group stays, keeps playing, and offers removal only. A track that left the album goes through ticket 04's removal rule.

**Blocked by:** 04

**Status:** resolved

- [x] Only missing tracks are fetched
- [x] A track that left `trackIds` goes through the removal rule
- [x] A 404 leaves the group intact and offers removal only
- [x] An outage changes nothing and reports the failure
- [x] The action is disabled offline and hidden on a complete group
- [ ] In the browser, a killed album download resumes from the Downloads page and ends complete
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

`Downloads.resumeGroup(groupId)` takes any group: it reads the kind from the id (`album:` or `playlist:`) and asks the server for the current tracks, so ticket 07 can call it as is. It resolves `resumed`, `gone` (404, nothing changed) or `failed` (outage or other error, nothing changed). Tracks that left go through the same `#removeMembers` rule `removeGroup` uses, after their queued jobs are cancelled. Unit tests in `downloads.test.ts` ("resumeGroup") cover the first four criteria; `readGroup` now returns `total`, which the group page uses to hide Resume on a complete group. Disabled offline via `Connectivity.online`; a 404 hides Resume for that group and leaves Remove.

The browser criterion is deferred to ticket 09's walk: the browser extension was not connected.
