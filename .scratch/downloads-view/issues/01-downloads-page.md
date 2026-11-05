# 01: The Downloads page opens with no server

**What to build:** A `/downloads` page, linked from the sidebar and from the offline panel, lists every Download Group and a Singles entry, and renders from the offline store alone. It opens on a cold launch with the server down. Each group shows its name, its size and how much of it is on the device, such as `2 of 76`, and live progress while it downloads. Source: `spec.md`, "Routes and placement" and "Group state".

A track is a Single if its record has no `groupId` and no group lists it. The count is how many of a group's `trackIds` have a `done` record, over how many it lists.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Group counts and Singles membership are pure and unit tested
- [ ] A track downloaded alone and then with an album appears under the album only
- [ ] A removed track leaves its group partial
- [ ] A running download's progress shows on the page
- [ ] The sidebar and the offline panel both link to the page
- [ ] With nothing downloaded, the page is a single line of text
- [ ] In the browser, with the server down, a cold launch opens the page and it lists what was downloaded
- [ ] `mise run check` is at 0 errors and 0 warnings
