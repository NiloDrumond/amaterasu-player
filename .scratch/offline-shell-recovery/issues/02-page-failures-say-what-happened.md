# 02: Page failures say what happened

**What to build:** Every page failure tells the listener what actually happened. An unreachable server shows the offline panel inside the shell, however the outage began, and a real 500 or 404 shows as itself. A pure classifier beside the guard interpretation turns a load's status and message into the page error. Every protected page load that throws on failure moves to it in one pass, including the admin pages and the list pages that render an inline "Network error" today. The protected boundary then reads only the `offline` marker, and the guess from a stale session plus a 500 is removed. Source: `spec.md`, "Page failure classifier".

The boundary can only drop its guess once every load reports outages honestly, so this ticket is not split. Loads that deliberately fall back to empty data, such as the home page's sections, keep doing so. The admin guard is unchanged.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] A null status gives the offline error
- [ ] A 404 keeps the page's own not-found message
- [ ] Any other status stays that status, with 500 as the fallback
- [ ] A failure with no message gives the right status and text
- [ ] The classifier takes no connectivity input
- [ ] No protected page load reports a network failure as a plain 500 or an inline error
- [ ] The protected boundary no longer reads the stale flag
- [ ] In the browser, an outage that starts mid-session shows the offline panel inside the shell, on a detail page and on a list page
- [ ] In the browser, on a stale session, a real 404 and a real 500 show as themselves
- [ ] `mise run check` is at 0 errors and 0 warnings
