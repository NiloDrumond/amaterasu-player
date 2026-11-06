# 10: A proxy's gateway error counts as an outage

**What to build:** When a reverse proxy answers 502, 503 or 504 because the app behind it is down, the app treats that as offline. With a cached user, `/downloads` opens on a cold launch and the shell stays up. Pages that need the server show the offline panel, with its Downloads link. Source: `spec.md`, "Routes and placement": "Neither calls the server, so neither can fail on an outage."

**Decision:** this reverses the Out of Scope line in `.scratch/offline-shell-recovery/spec.md`, which is updated to say so. Nilo chose to go ahead on 2026-11-06. `docs/offline-playback-plan.md` says "the server's answer always wins", and the client cannot tell a proxy's 502 from one the server sent, so these statuses read as no answer from the server. The server only sends 503 from its health check and the disabled Grafana proxy, not from `/api/auth/me`.

The change has two parts:

- `classifyGuardResult` and `classifyPageFailure` treat 502, 503 and 504 as they treat a null status. A plain 500 stays an error: it is an app bug, not an outage. A 401 still clears the cached profile.
- `networkFirstShell` in the service worker falls back to the cached shell on those statuses, not only when the fetch throws, so a cold launch does not render the proxy's error page.

`SessionRecheck` needs no change: its probe already treats 502 and 503 as no definite answer, so a stale session waits for a 2xx or a 401. Its tests do not list 504, so add it.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] The failure is reproduced first, with a proxy in front of a stopped app container
- [x] 502, 503 and 504 resolve as offline, with and without a cached user
- [x] A plain 500, a 429 and a 401 behave as they do today
- [x] A cold launch gets the cached shell, not the proxy's error page
- [x] A stale session recovers by itself once the server answers
- [x] In the browser, with a proxy up and the app stopped, a cold launch opens `/downloads` and lists what was downloaded
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

Walked on 2026-11-06 with nginx in front of the app on `localhost:4602`, with the app container stopped so the proxy answered 504.

- Before the fix, a cold launch of `/downloads` rendered nginx's own `504 Gateway Time-out` page.
- After the fix, the same launch opened the shell and listed the album while `/api/auth/me` answered 504. `/albums` showed the offline panel, and its link reached `/downloads`.
- With the app back, the stale session probed, got a 200 and reran the layout 18 seconds later, with no reload. `/api/playlists/recent`, which a stale load skips, confirmed the rerun.

Only 504 was seen in the browser. 502 and 503 are covered by unit tests. A 200 with a body that is not the API's is reported as 502 by `api()`, so it now reads as offline too, which also covers a captive portal.
