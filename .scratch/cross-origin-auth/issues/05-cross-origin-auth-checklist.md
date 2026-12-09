# 05: Cross-origin auth walkthrough

**What to build:** Run the P6a walkthrough against a real Server, with the bundle served at `https://localhost` and the deployed Server on another origin, and record it in `docs/cross-origin-auth-checklist.md` in the style of the earlier checklists. This covers what the unit tests can't: DB-backed behaviour, nginx and the migration. Source: `spec.md`, "Testing Decisions".

**Blocked by:** 01, 02, 03, 04

**Status:** ready-for-agent

- [ ] The identity migration applies to an existing database, and `GET /api/server` answers with a stable `instanceId`
- [ ] Sign-in, and a reload that keeps the session
- [ ] Browsing the library
- [ ] Playback with sound and the visualizer, and seeking
- [ ] Covers and lockscreen artwork
- [ ] A download
- [ ] A scrobble and a favourite reach the Server
- [ ] The Outbox replays with the bearer session
- [ ] An expired token mid-track, forced with a short TTL in a dev build, resumes once
- [ ] Sign-out ends the session, and media URLs stop working
- [ ] The nginx access log shows scrubbed `token` values
- [ ] The browser deployment is unchanged: cookie sign-in, same media URLs, no media-token request
