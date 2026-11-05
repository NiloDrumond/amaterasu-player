# 03: A stale session recovers by itself

**What to build:** Once the server answers, a stale session becomes a normal session without a tap. Recent playlists fill in and preferences reload, and an expired session goes to login with the cached profile cleared. An open offline panel loads the page behind it. Playback and the shell are not disturbed along the way, and a server answering with errors leaves the stale shell in place. Source: `spec.md`, "Session recheck".

A small state class owns the decision to recheck, with its connectivity source, probe, rerun action and timer injected, in the shape of the `Connectivity` store. It is active only while the session is stale. Triggers are a connectivity transition from offline to online, the tab becoming visible, and a 30 second timer while the tab is visible. The timer covers a home server going down while the device stays connected.

The probe asks for the current user through the existing service call. A plain layout rerun is not used as the probe, because a 5xx would throw from the layout and unmount the shell and the player. A success or a 401 triggers the rerun, which invalidates a named dependency on the protected layout load alone, so page data is not refetched. If the offline panel is showing when the session goes fresh, the panel reruns all loads.

A mid-session outage is not a stale session and gets no timed recheck. It keeps the panel's rule that a page on a reachable-looking network must not retry in a loop.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Each trigger starts a probe while the session is stale
- [x] Nothing happens when the session is not stale
- [x] A hidden tab does not tick
- [x] Only one probe runs at a time, and a trigger during a probe is ignored
- [x] A 200 and a 401 trigger the rerun
- [x] No response or any other status leaves the session stale, and rechecks continue
- [x] Teardown stops everything
- [x] In the browser, after a real outage, recent playlists return and preferences reload with no tap, and page data is not refetched
- [x] In the browser, a session expired during the outage lands on login with the current path, and the cached profile is cleared
- [x] In the browser, an open offline panel loads the page behind it with no tap, and "Try again" still works
- [x] In the browser, a 5xx during recovery leaves the shell and playback in place
- [x] In the browser, "Try again", a connectivity transition and "Go home" on a stale session leave the shell in place on a 5xx
- [x] `mise run check` is at 0 errors and 0 warnings

- Checked in a browser on 2026-11-05 against the production bundle (`build/` behind a static server with a fallback and an `/api` proxy that logged each request, the local Rust server, a scratch database and a generated three-track library), with a real outage: killing the proxy refused requests while `navigator.onLine` stayed true, and killing only the Rust server made the proxy answer 500. A cold load during the outage opened stale. With a downloaded track playing behind the offline panel, 500s at 30 second intervals left the shell and audio in place, and DOM marks on the sidebar and the audio element survived. With the server back, the next tick loaded the album behind the panel and returned recent playlists with no tap, and playback ran on throughout. On the home page a `visibilitychange` event recovered with only `/api/auth/me` (probe, then layout) and `/api/playlists/recent`, so no page data was refetched. "Try again" stayed on the panel during the outage and recovered once the server was back. With the session rows deleted during the outage, `offline` and `online` events landed on `/login?redirectTo=/albums` with the cached profile cleared.
- The `visibilitychange`, `offline` and `online` events were dispatched by hand: the listeners are the real ones, the tab switch and network change were not. Review afterwards narrowed a definite answer from anything under 400 to a 2xx or a 401. That change was rewalked in the second check below.
- A client navigation does not rerun the protected layout, because its load reads `url.pathname` only on the redirect branch. A mid-session outage therefore never turns stale, even across navigations. A session goes stale on a cold load.
- SvelteKit reloads a failed page on any rerun, because a failed node is not in the current branch. So the recheck's `invalidate` usually recovers the page behind the panel itself, and the panel's `invalidateAll` only matters when the page fails again in that rerun.
- Review found that "Try again", the panel's connectivity transition and "Go home" all reran the layout with no probe, so on a stale session a 5xx there would throw from the layout and unmount the shell and player. All three now defer to the recheck during a stale session, and the spec records the change. Mid-session behaviour is unchanged.
- Second browser check on 2026-11-05, same setup, on a stale session with the Rust server down so the proxy answered 500. "Try again" and an `online` event each sent only `/api/auth/me`, with no album fetch, and the shell stayed. From a real 500 on `/tracks`, "Go home" kept the shell and sent no `/api/auth/me`. With the server back, "Try again" loaded the album and recent playlists. With the session rows deleted, "Try again" landed on `/login?redirectTo=/tracks` with the cached profile cleared.
- Known gap, not in this ticket: a 5xx in the short window between a successful probe and its rerun still throws from the layout, and a lost connection after a 401 probe has already cleared the cached profile, so it shows the offline error instead of login. Closing it would need the layout to accept the probe's answer, which is more than the window is worth.
- Known gap, not in this ticket: on a mid-session outage, "Try again" still reruns the layout, so a server answering 5xx there unmounts the shell. The session is not stale there, so user story 12 does not cover it.
- The mid-session gap above closed on 2026-11-05. `SessionRecheck.retry()` asks once, stale or not, and starts no timer. "Try again", the panel's connectivity transition and "Go home" all use it under the shell, so a 5xx no longer unmounts the shell on a mid-session outage. A bad 200 body now reads as 502 (ticket 02), so it is not taken for a definite answer either. Under the root boundary there is no recheck, and those paths still rerun directly.
- Checked in a browser on 2026-11-05, same setup as ticket 02, with DOM identity checks on the sidebar and audio element and audio playing throughout. With the proxy answering 500 after a real outage, "Try again" and an `online` event each sent only `/api/auth/me`, and the shell stayed. The same held for a 200 HTML answer. From a real 500, "Go home" kept the shell and sent one probe. With the server healthy, "Try again" loaded the page behind the panel. With the session rows deleted, "Go home" landed on `/login?redirectTo=/` with the cached profile cleared.
- The probe-to-rerun window above stays open, for the reason given there.
