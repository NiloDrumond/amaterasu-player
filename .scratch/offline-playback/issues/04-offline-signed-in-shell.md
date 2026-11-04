# 04: Signed-in shell opens offline with a cached profile

**What to build:** A cold launch with no network renders the signed-in shell (sidebar, player bar) from a cached profile instead of the full-page offline error. The 503 the protected layout throws today unmounts the shell, which would make the next plan's Downloads view unreachable exactly when it's needed. Source: `docs/offline-playback-plan.md` Task 8.

The cached profile lives in `localStorage` under one key. Every access is wrapped in try/catch and a corrupt value reads as null. It is display data only: the session cookie remains the credential. `resolveSession(status, user, cached)` sits beside `classifyGuardResult`:
- online and authenticated → `authenticated`, `stale: false`
- offline with a cached profile → `authenticated`, `stale: true`
- offline with no cached profile → `offline`
- 401 → `login`
- anything else → `error`

The protected layout uses it, and a stale session returns the cached user with an empty `recentPlaylists`. The `(auth)` and admin guards keep `classifyGuardResult`.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Offline with a cached profile authenticates as stale
- [x] Offline with no cached profile stays offline
- [x] A 401 resolves to login even with a cached profile, and clears the cache (Review Focus 4)
- [x] An online success refreshes the cached profile
- [x] A 500 resolves to error and leaves the cache untouched
- [x] In the browser, an offline cold launch renders the shell, not the offline panel
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

- `resolveSession` stays pure, as specified. The cache effects live in `syncSession(status, user)` beside it, which the protected layout calls. The "a 401 clears" and "a success refreshes" tests target `syncSession`.
- `signOut()` clears the cached profile before the request, so it holds when the request fails. Not on this ticket's list, but the checklist in ticket 05 needs it. Unit-tested only.
- Added beyond the ticket: `(protected)/+error.svelte` and a `stale` flag on the layout data, with the error UI moved to `$lib/components/error-panel.svelte`. Without them, a cold launch on `/albums/<id>` went from the offline panel to a shell-less "500 Failed to load album": the layout now succeeds, so the page load fails and falls through to the root boundary. A side effect online: a 404 on a page under the shell now keeps the sidebar.
- Browser check through Claude in Chrome against the production bundle (`build/` behind a small static server with a fallback and an `/api` proxy, and the local Rust server), with a real outage: the static server was killed, so requests were refused at the socket. Cold launch at `/` rendered the shell with the cached name; `/albums/<id>` rendered the shell with the offline panel; "Try again" after restart loaded the album. Not walked against the built image; that is ticket 05.
- `vite preview` does not work for this check: the shell it serves uses relative `./_app` paths, so a deep offline URL sticks on "Loading…". `build/index.html` uses absolute paths and is fine.
- Not addressed: while the shell is open and stale, nothing refetches `/api/auth/me` when the connection returns unless a page shows the panel, so `recentPlaylists` stays empty until a reload. A mid-session outage (stale false) still shows a page load failure as a plain 500, inside the shell.
