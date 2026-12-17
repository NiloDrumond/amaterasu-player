# 03: Download an album as a group

**What to build:** A listener taps a download button in the album detail header and every track on the album downloads, two at a time, each with its own progress. A group record (`album:{uuid}`) is stored with the album name, every member track id, and the album cover. Source: `docs/offline-playback-plan.md` Task 5 (`enqueueAlbum`, concurrency) and Task 9 (album header).

Playlist download is out of scope; it lands with the Downloads view.

**Blocked by:** 01 (Download one track to the device)

**Status:** resolved

- [x] Two downloads run at once and the third waits, starting when one finishes
- [x] A 404 on one track marks it `error` without stalling the queue; the next queued track still runs
- [x] `enqueueAlbum` writes a group record with every member id, in order, and stores the cover
- [x] Tracks already `done` are not fetched again when their album is enqueued
- [x] The album header shows the download button in the existing header action pattern
- [x] In the browser, downloading an album ends with every track `done`
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

- Implemented in 544c258..180f475 on `mobile`.
- Browser check done through Claude in Chrome on the 6-track album `0bd4ad28` (451 MB): never more than 2 downloading, each next fetch started as one finished, all 6 rows `done`, group in page order with its JPEG cover, every OPFS file size equal to its record's `bytes`, and still `Downloaded` after a reload.
- Seen in that run, not addressed here: `navigator.storage.persisted()` read false afterwards, and the dev console showed a service worker registration failure (`ServiceWorker script evaluation failed`). Neither was investigated, and this change touched neither area.
- The header button is a labelled ghost button (`download-album-button.svelte`), not `download-button.svelte` as Task 9 reads. That matches the header's other actions; per-track rings stay on the rows. `Downloads.statusOfAll()` was added for it.
- The group is written before the cover is fetched, then rewritten with `coverKey`, so a hung or failed cover costs only the artwork. A stored cover is reused on re-enqueue. Persistence is also awaited before the cover fetch, since the cover can be the first byte.
- For the Downloads view: `trackIds` is the authority on membership. A track already on the device when its album is enqueued keeps `groupId: null` (noted in `records.ts`).
- The plan's `docs/offline-playback-checklist.md` belongs to ticket 05.
- The service worker failure above diagnosed and fixed on 2026-11-05. It was dev only: SvelteKit's dev `$service-worker` module has no `base` export, so importing it failed the worker at link time. The worker now derives `base` itself. In the browser, the dev worker activates and pages still load, and the production worker still activates, controls the page and holds the shell.
- `persisted()` reading false stays open as checklist defect 5, for P6.
