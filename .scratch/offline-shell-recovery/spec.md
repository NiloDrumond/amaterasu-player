# Offline shell recovery

**Status:** resolved

## Problem Statement

A listener can now open the signed-in shell with no network, but the app does not recover well and cannot tell an outage from a real failure.

Once the server is reachable again, an open stale session stays stale. The sidebar's recent playlists stay empty, and if the session expired during the outage, the listener keeps a shell that looks signed in. Nothing rechecks until something happens to rerun the layouts.

Page failures also say the wrong thing. Page loads report an unreachable server as a plain 500, so the boundary has to guess. During a stale session a 500 the server really returned reads as "You're offline". During an outage that starts mid-session, the listener sees "500 Failed to load album" instead of the offline panel with its retry. List pages show a third version, an inline "Network error".

Separately, opening an album that does not exist shows a 500, because the server answers "Database error" where it should answer 404. The album page's "Album not found" can never appear.

## Solution

A stale session rechecks the server by itself and becomes a normal session as soon as the server answers. Recent playlists fill in and preferences reload without a tap. If the session has expired, the listener goes to the login page and the cached profile is cleared. Playback and the shell are not disturbed along the way.

Every page failure says what actually happened. An unreachable server always shows the offline panel inside the shell, however the outage began. A real server error shows as that error. A missing album shows "Album not found".

## User Stories

1. As a listener in a stale session, I want the app to notice the server is back, so that I don't have to reload to get a working app.
2. As a listener in a stale session, I want my recent playlists to appear once the server is back, so that the sidebar is complete again.
3. As a listener in a stale session, I want my saved preferences to reload once the server is back, so that I see my real column and volume settings.
4. As a listener whose phone regains its connection, I want the recheck to happen right away, so that recovery feels immediate.
5. As a listener whose home server went down while my device stayed connected, I want the app to recover too, so that recovery doesn't depend on my device reporting a network change.
6. As a listener returning to a background tab, I want the app to recheck when the tab becomes visible, so that I don't wait for the next timed recheck.
7. As a listener, I want a hidden tab not to keep polling, so that an idle app doesn't waste battery or requests.
8. As a listener whose session expired during an outage, I want to land on the login page once the server answers, so that I don't keep a shell that looks signed in.
9. As a listener on a shared device, I want the cached profile cleared when a recheck finds the session expired, so that a later offline launch doesn't open the shell as me.
10. As a listener, I want login to bring me back to the page I was on, so that an expired session costs me as little as possible.
11. As a listener playing a downloaded track during an outage, I want playback to continue through a recheck, so that recovery never interrupts music.
12. As a listener, I want a server that is answering with errors to leave my stale shell in place, so that a server still starting up doesn't throw me out of the app.
13. As a listener, I want rechecks to keep going while the server stays unreachable, so that recovery still happens after a long outage.
14. As a listener looking at the offline panel when the server returns, I want the page behind it to load by itself, so that I don't have to press "Try again".
15. As a listener, I want "Try again" to keep working, so that I can retry before the next recheck.
16. As a listener who loses the connection mid-session, I want to see the offline panel when I open a page, so that I know the problem is the connection.
17. As a listener who loses the connection mid-session, I want the sidebar and player bar to stay, so that I can keep listening.
18. As a listener in a stale session, I want a real server error to show as an error, so that I'm not told I'm offline when I'm not.
19. As a listener in a stale session, I want a real 404 to show as not found, so that I'm not sent to retry something that doesn't exist.
20. As a listener on a list page during an outage, I want the same offline panel as everywhere else, so that the app explains an outage one way.
21. As a listener following a stale link to a removed album, I want to see "Album not found", so that I know the album is gone and that nothing is broken.
22. As a listener following a link to a removed item of any other kind, I want a not-found page rather than a server error, so that the app is honest about what happened.
23. As an operator, I want a missing row not to be logged as a database failure, so that the logs only show real database problems.
24. As an operator, I want real database failures to still answer 500, so that outages aren't hidden behind a 404.
25. As a developer adding a page, I want one place that turns a failed load into a page error, so that a new page reports outages correctly without extra work.

## Implementation Decisions

### Page failure classifier

- A pure classifier joins the guard interpretation already in the auth guard module. It takes a load's status and message and returns the page error to throw.
- An unreachable server (a null status) gives the offline error, using the existing `offline` marker on the app error. A 404 keeps the page's own not-found message. Any other status stays that status, with 500 as the fallback.
- Null remains the only offline signal. The classifier takes no connectivity input, for the reason the guard already documents: `navigator.onLine` reports true on a LAN with the server down.
- Every protected page load that throws on failure goes through it. List pages that render an inline error today move to it as well, so an outage has one presentation.
- The admin pages use the classifier too, so an outage reads the same there. Their guard is unchanged.
- The protected boundary reads only the `offline` marker. The inference from a stale session plus a 500 is removed.
- Loads that deliberately fall back to empty data, such as the home page's sections, keep doing so.

### Session recheck

- A small state class owns the decision to recheck. It takes a connectivity source, a probe, a rerun action, and a timer, all injected. It follows the shape of the `Connectivity` store.
- It is active only while the session is stale, and it stops once the session is fresh. The protected shell starts it and tears it down.
- Triggers: a connectivity transition from offline to online, the tab becoming visible, and a timer every 30 seconds while the tab is visible. The timer covers the LAN case, where the browser never reports a change.
- Only one probe runs at a time. A trigger during a probe is ignored.
- The probe asks for the current user through the existing service call, which keeps the cached profile in step with the answer. A plain layout rerun is not used as the probe: a 5xx would throw from the layout and unmount the shell and the player.
- A definite answer (a success or a 401) triggers the rerun. No response or any other status leaves the session stale, and rechecks continue.
- The protected layout load declares a named dependency, and the rerun invalidates that alone, so page data is not refetched and the current page is not disturbed.
- After a rerun, the existing paths take over. A success gives a fresh session, recent playlists, and the preferences reload that already exists. A 401 redirects to login with the current path.
- If the offline panel is showing when the session goes fresh, the panel reruns all loads so the failed page recovers. Its transition-only rule for connectivity stays as it is for a mid-session outage.
- Under the shell, nothing on the panel reruns the layout directly, stale or not, because that is the 5xx path the probe exists to avoid. "Try again" asks through the probe once. During a stale session the connectivity transition is left to the recheck, which hears the same event. "Go home" navigates without rerunning the layouts, then asks once.
- A mid-session outage is not a stale session, so it gets no timed recheck. It keeps the panel, its connectivity transition, and "Try again", each of which is a single probe. This keeps the panel's rule that a page on a reachable-looking network must not retry in a loop.

### Server error mapping

- The server's error response maps a `sqlx` row-not-found database error to 404 Not Found. Every other database error stays a 500.
- A mapped not-found is not logged as a database error.
- The mapping is in the error response only, so internal code that matches on the error keeps working.
- This is deliberately global. It fixes the album lookup and every other single-row lookup that misses.
- The album handler's existing not-found branch stays, as it is harmless.

## Testing Decisions

A good test exercises external behaviour through a public interface, with expected values taken from the spec rather than recomputed the way the code does. Tests must survive a refactor that keeps behaviour.

Three seams, confirmed before writing this spec:

- **Page failure classifier (web, unit).** Null gives the offline error. 404 keeps its message. A 500, a 429 and a null-message failure give the right status and text. Prior art: the existing guard tests.
- **Session recheck (web, unit).** A fake connectivity source and fake timers drive it. Cover each trigger, nothing happening when not stale, a hidden tab not ticking, one probe at a time, rerun on 200 and on 401, no rerun on null or 5xx, continued rechecks after a failure, and teardown stopping everything. Prior art: the connectivity store tests.
- **Server error mapping (server, unit).** Row-not-found responds 404, another `sqlx` error responds 500. Prior art: the unit tests beside the server's modules. The repo has no DB-backed handler tests and this spec does not add any.

Wiring is checked in a browser against the production bundle, with a real outage, as on ticket 04: each loader's use of the classifier, the layout rerun, the panel recovering, and a 401 reaching login. `vite preview` is not suitable, because its shell uses relative asset paths. Serve the static build with a fallback and an `/api` proxy.

## Out of Scope

- The P5 checklist walk (`offline-playback` ticket 05). It stays its own ticket.
- The Downloads view, and its link on the offline panel.
- Offline fallbacks for page content. Pages that need the server still show the offline panel.
- Scrobble and favourite outbox replay.
- Rechecking from the admin area, which sits outside the protected shell and never opens stale.
- Treating a proxy's 502 or 504 as offline. Done later by `downloads-view` ticket 10, which reverses this: a cold launch with a reachable proxy and a dead server now opens from the cache.
- Changing how volume is reconciled on going fresh: the listener's current volume still wins.

## Further Notes

- Follows `offline-playback` ticket 04. Its comments record the three gaps this spec closes.
- Ticket 05's checklist does not depend on this work, but its "cold launch" and sign-out rows are worth rewalking if this lands first.
- The 30 second interval is a constant, not a preference.
