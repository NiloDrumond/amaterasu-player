# 05: Storage totals and clear-all

**What to build:** The Downloads page shows the total space in use and a size per group, and offers a clear-all action that asks first. Clear-all cancels the queue, deletes all records, groups and covers, and walks the OPFS directory. It leaves the outbox alone. Source: `spec.md`, "Clear-all and accounting".

The total comes from what the blob store holds, not from summing records. A killed download leaves a 0-byte stub with no record, so clear-all cannot work from the records.

**Blocked by:** 04

**Status:** resolved

- [x] The total reflects stored bytes that have no record
- [x] A group's size sums its members' recorded bytes
- [x] Clear-all removes stored bytes with no record
- [x] Clear-all cancels running and queued downloads
- [x] Clear-all leaves the outbox untouched
- [x] Clear-all needs a confirmation, and cancelling it changes nothing
- [ ] In the browser, after a killed download and a clear-all, the OPFS directory is empty
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

`readLibrary(store, blobs)` (`apps/web/src/lib/offline/offline-library.ts`) now returns `total` from `BlobStore.usage()`, so bytes with no record count. Group sizes were already summed from members' recorded bytes (existing `summarizeLibrary` tests, a shared track counting in both). `Downloads.clearAll` cancels every queued and running job, then `BlobStore.clear()` (OPFS walks the `downloads` directory, so stubs go), then `OfflineStore.clearLibrary()`, one IDB transaction over downloads, groups and covers only. The outbox is outside that transaction's scope and outside the `OfflineStore` interface, so it cannot be touched; there is no unit test for it because no outbox module or IDB fake exists yet. The Downloads page shows the total and a Clear all button that opens an in-app dialog; Cancel only closes it. Tests: `readLibrary` in `offline-library.test.ts`, `clearAll` in `downloads.test.ts`. The browser criterion is deferred to ticket 09's walk, since no browser was connected.
