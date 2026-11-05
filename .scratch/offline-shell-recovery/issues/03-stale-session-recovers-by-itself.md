# 03: A stale session recovers by itself

**What to build:** Once the server answers, a stale session becomes a normal session without a tap. Recent playlists fill in and preferences reload, and an expired session goes to login with the cached profile cleared. An open offline panel loads the page behind it. Playback and the shell are not disturbed along the way, and a server answering with errors leaves the stale shell in place. Source: `spec.md`, "Session recheck".

A small state class owns the decision to recheck, with its connectivity source, probe, rerun action and timer injected, in the shape of the `Connectivity` store. It is active only while the session is stale. Triggers are a connectivity transition from offline to online, the tab becoming visible, and a 30 second timer while the tab is visible. The timer covers a home server going down while the device stays connected.

The probe asks for the current user through the existing service call. A plain layout rerun is not used as the probe, because a 5xx would throw from the layout and unmount the shell and the player. A success or a 401 triggers the rerun, which invalidates a named dependency on the protected layout load alone, so page data is not refetched. If the offline panel is showing when the session goes fresh, the panel reruns all loads.

A mid-session outage is not a stale session and gets no timed recheck. It keeps the panel's rule that a page on a reachable-looking network must not retry in a loop.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Each trigger starts a probe while the session is stale
- [ ] Nothing happens when the session is not stale
- [ ] A hidden tab does not tick
- [ ] Only one probe runs at a time, and a trigger during a probe is ignored
- [ ] A 200 and a 401 trigger the rerun
- [ ] No response or any other status leaves the session stale, and rechecks continue
- [ ] Teardown stops everything
- [ ] In the browser, after a real outage, recent playlists return and preferences reload with no tap, and page data is not refetched
- [ ] In the browser, a session expired during the outage lands on login with the current path, and the cached profile is cleared
- [ ] In the browser, an open offline panel loads the page behind it with no tap, and "Try again" still works
- [ ] In the browser, a 5xx during recovery leaves the shell and playback in place
- [ ] `mise run check` is at 0 errors and 0 warnings
