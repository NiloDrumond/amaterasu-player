# 01: The Downloads page opens with no server

**What to build:** A `/downloads` page, linked from the sidebar and from the offline panel, lists every Download Group and a Singles entry, and renders from the offline store alone. It opens on a cold launch with the server down. Each group shows its name, its size and how much of it is on the device, such as `2 of 76`, and live progress while it downloads. Source: `spec.md`, "Routes and placement" and "Group state".

A track is a Single if its record has no `groupId` and no group lists it. The count is how many of a group's `trackIds` have a `done` record, over how many it lists.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Group counts and Singles membership are pure and unit tested
- [x] A track downloaded alone and then with an album appears under the album only
- [x] A removed track leaves its group partial
- [x] A running download's progress shows on the page
- [x] The sidebar and the offline panel both link to the page
- [x] With nothing downloaded, the page is a single line of text
- [x] In the browser, with the server down, a cold launch opens the page and it lists what was downloaded
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

Implemented. Browser rows were walked on 2026-11-06 against an image built from this tree, on a fresh origin (`localhost:4601`), with the app container stopped for the outage. A fresh tab opened `/downloads` with `/api/auth/me` failing to fetch and listed the album and the Single, and the offline panel on `/albums` linked back to it. Live progress was seen on a 26-track album, reached through the sidebar link. Layout was read from the DOM only: screenshots timed out in the automated window, so nobody has looked at the rows yet.

"A removed track leaves its group partial" is unit tested through `Downloads.remove`. It was not walked, because the row menu would not open under automation.

Two gaps were left open, both in the protected guard rather than this page:

- With no cached user (signed out, or after a 401), the guard throws to the root boundary, so `/downloads` does not open. The offline panel hides its link there, because it would only loop back. Now recorded in the spec's Out of Scope.
- An outage that still gets a response, such as a proxy's 502, resolves as `error`, not `offline`, even with a cached user. This comes from reading the code and was not reproduced. See ticket 10, which needs triage because `offline-shell-recovery` put this out of scope.

The Singles row is hidden when there are no Singles, so the empty page stays one line.
