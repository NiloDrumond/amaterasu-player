# 10: A proxy's gateway error counts as an outage

**What to build:** When a reverse proxy answers 502, 503 or 504 because the app behind it is down, the app treats that as offline. With a cached user, `/downloads` opens on a cold launch and the shell stays up. Pages that need the server show the offline panel, with its Downloads link. Source: `spec.md`, "Routes and placement": "Neither calls the server, so neither can fail on an outage."

**Decision needed first:** this reverses `.scratch/offline-shell-recovery/spec.md`, which lists under Out of Scope: "Treating a proxy's 502 or 504 as offline. These stay server errors, and a cold launch with a reachable proxy and a dead server still shows an error." That spec gives no reason. If this goes ahead, update that line. If it stays out of scope, mark this ticket `wontfix` and add the limit to this spec's Out of Scope. A real tension to weigh: `docs/offline-playback-plan.md` says "the server's answer always wins", and the client cannot tell a proxy's 502 from one the server sent. The server itself only sends 503 from its health check and the disabled Grafana proxy, not from `/api/auth/me`.

The change has two parts:

- `classifyGuardResult` and `classifyPageFailure` treat 502, 503 and 504 as they treat a null status. A plain 500 stays an error: it is an app bug, not an outage. A 401 still clears the cached profile.
- `networkFirstShell` in the service worker falls back to the cached shell on those statuses, not only when the fetch throws, so a cold launch does not render the proxy's error page.

`SessionRecheck` needs no change: its probe already treats 502 and 503 as no definite answer, so a stale session waits for a 2xx or a 401. Its tests do not list 504, so add it.

**Blocked by:** None (can start immediately once triaged)

**Status:** needs-triage

- [ ] The failure is reproduced first, with a proxy in front of a stopped app container
- [ ] 502, 503 and 504 resolve as offline, with and without a cached user
- [ ] A plain 500, a 429 and a 401 behave as they do today
- [ ] A cold launch gets the cached shell, not the proxy's error page
- [ ] A stale session recovers by itself once the server answers
- [ ] In the browser, with a proxy up and the app stopped, a cold launch opens `/downloads` and lists what was downloaded
- [ ] `mise run check` is at 0 errors and 0 warnings
