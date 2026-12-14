# 05: Cross-origin auth walkthrough

**What to build:** Run the P6a walkthrough against a real Server, with the bundle served at `https://localhost` and the deployed Server on another origin, and record it in `docs/cross-origin-auth-checklist.md` in the style of the earlier checklists. This covers what the unit tests can't: DB-backed behaviour, nginx and the migration. Source: `spec.md`, "Testing Decisions".

**Blocked by:** 01, 02, 03, 04

**Status:** resolved

- [x] The identity migration applies to an existing database, and `GET /api/server` answers with a stable `instanceId`
- [x] Sign-in, and a reload that keeps the session
- [x] Browsing the library
- [x] Playback with sound and the visualizer, and seeking
- [x] Covers and lockscreen artwork
- [x] A download
- [x] A scrobble and a favourite reach the Server
- [x] The Outbox replays with the bearer session
- [x] An expired token mid-track, forced with a short TTL in a dev build, resumes once
- [x] Sign-out ends the session, and media URLs stop working
- [x] The nginx access log shows scrubbed `token` values
- [x] The browser deployment is unchanged: cookie sign-in, same media URLs, no media-token request

## Comments

**2026-12-09, local walk (agent).** Walked against a local Server, the shipped
nginx config in Docker and headless Chrome; recorded in
`docs/cross-origin-auth-checklist.md`. Ticked boxes passed locally.

- **Failed: expiry mid-track while playing.** The 401 is retried once with a
  fresh token at the same position, but playback stays paused: the element
  fires `pause` on the error, the bar's `onpause` clears `player.isPlaying`, and
  the retry restores a paused track. Seen 3 times out of 4. The 4th time the
  first error got no retry and the player skipped to the next track (cause not
  found). The paused case worked. Left unfixed, as instructed; it needs a fix
  and a re-walk.
- **Left for Nilo, against the deployed Server:** the migration on the
  production database (with `instanceId` stable across a restart and a
  redeploy), the nginx access log on the real deployment, the cross-origin walk
  against the deployed Server, the browser deployment there, and hearing
  playback. Steps are in the checklist's last section.

**2026-12-09, expiry fix (agent).** Fixed in `ba49da3` and re-walked locally:
the playing case now resumes playing at the same position (3 of 3), a track
that started on a stale token gets a retry again later instead of skipping
(the 4th-run cause), and the paused case still works. Details under
"Expiry mid-track: failed, fixed, re-walked" in the checklist. The
deployed-Server items above are still Nilo's.

**2026-12-14.** Closed by Nilo, along with the deployed-Server items in the
checklist's last section.
