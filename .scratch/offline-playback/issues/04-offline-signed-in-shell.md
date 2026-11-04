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

**Status:** ready-for-agent

- [ ] Offline with a cached profile authenticates as stale
- [ ] Offline with no cached profile stays offline
- [ ] A 401 resolves to login even with a cached profile, and clears the cache (Review Focus 4)
- [ ] An online success refreshes the cached profile
- [ ] A 500 resolves to error and leaves the cache untouched
- [ ] In the browser, an offline cold launch renders the shell, not the offline panel
- [ ] `mise run check` is at 0 errors and 0 warnings
