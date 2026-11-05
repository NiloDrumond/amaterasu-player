# 02: Page failures say what happened

**What to build:** Every page failure tells the listener what actually happened. An unreachable server shows the offline panel inside the shell, however the outage began, and a real 500 or 404 shows as itself. A pure classifier beside the guard interpretation turns a load's status and message into the page error. Every protected page load that throws on failure moves to it in one pass, including the admin pages and the list pages that render an inline "Network error" today. The protected boundary then reads only the `offline` marker, and the guess from a stale session plus a 500 is removed. Source: `spec.md`, "Page failure classifier".

The boundary can only drop its guess once every load reports outages honestly, so this ticket is not split. Loads that deliberately fall back to empty data, such as the home page's sections, keep doing so. The admin guard is unchanged.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] A null status gives the offline error
- [x] A 404 keeps the page's own not-found message
- [x] Any other status stays that status, with 500 as the fallback
- [x] A failure with no message gives the right status and text
- [x] The classifier takes no connectivity input
- [x] No protected page load reports a network failure as a plain 500 or an inline error
- [x] The protected boundary no longer reads the stale flag
- [x] In the browser, an outage that starts mid-session shows the offline panel inside the shell, on a detail page and on a list page
- [x] In the browser, on a stale session, a real 404 and a real 500 show as themselves
- [x] `mise run check` is at 0 errors and 0 warnings

- Checked in a browser on 2026-11-05 against the production bundle (`build/` behind a static server with a fallback and an `/api` proxy, the local Rust server and a scratch database), with a real outage: the static server was killed, so requests were refused while `navigator.onLine` stayed true. Mid-session, `/tracks`, `/artists`, `/playlists`, `/collections`, `/tags` and four detail pages showed the offline panel inside the shell, and `/admin/tracks` and an admin album showed it too (admin has no shell of its own on an error). A reload during the outage opened stale from the cached profile. With the server back and the session still stale, unknown album and artist ids showed their 404s, and a real 500 (the `albums` table renamed in the scratch database) showed as a 500 on `/albums` and on an album page.
- Follow-ups found in review, not in this ticket: `search/+page.svelte` has no load and shows "No results" during an outage. `api()` also returns a null status when a success body fails to parse, so a 200 with a non-JSON body reads as offline.
- Follow-ups closed on 2026-11-05. Search now has a `+page.ts` load, so an outage shows the offline panel in place of "No results". `api()` reports an unparseable success body as a 502, and a connection lost mid-body stays a null status, so a 200 from a captive portal reads as a server error and not as offline. An audit of every protected load found two more swallowed failures, not in this ticket: `admin/albums/[id]` and `admin/artists/[id]` rendered failed sub-requests as empty lists. Both now use the classifier.
- Checked in a browser against the production bundle (`build/` behind a static server with a fallback and an `/api` proxy, the local Rust server, a throwaway Postgres and a generated three-track library), with the proxy killed for a real outage. `/search?q=band` showed the offline panel inside the shell with audio playing, and "Try again" loaded the results once the server was back. With a 200 HTML answer, `/tracks` showed "502 Invalid response from server". The admin changes are covered by the type checker and the shared classifier tests, not walked in a browser.
