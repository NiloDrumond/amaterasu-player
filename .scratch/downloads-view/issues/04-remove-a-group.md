# 04: A group can be removed in one action

**What to build:** A listener can remove a Download Group. Each member goes unless another group lists it or it was downloaded on its own, then the group record, then its cover unless something else still uses it. A group still downloading stops, and a cancelled download writes no record. Source: `spec.md`, "Removal".

The queue needs a way to cancel a track's queued or running download. Bytes are deleted before the record, as `remove()` already does.

**Blocked by:** 01, 03

**Status:** resolved

- [x] A track another group lists survives
- [x] A track with a null `groupId` survives, and shows as a Single afterwards
- [x] A track only this group wanted is deleted, record and bytes
- [x] A cover still in use survives
- [x] Removing a group mid-download cancels it, and no record appears afterwards
- [x] A failed delete can be retried and orphans no bytes
- [ ] In the browser, removing an album that shares a track with a downloaded playlist keeps that track in OPFS
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

`Downloads.removeGroup` (`apps/web/src/lib/state/downloads.svelte.ts`) cancels the group's own queued and running jobs, removes each member through `remove()` (bytes before record) unless another group lists it or its record has a null `groupId`, deletes the group record, then deletes its cover unless a group's `coverKey` or a remaining record's album still refers to it. `OfflineStore` gains `deleteCover`. Each job carries an `AbortController`: the fetch, the wait between retries, and the byte stream all stop on abort, and a cancelled job leaves no record, no bytes and no status. A group removed while its cover is still downloading is not brought back by the cover's arrival. The group page has a Remove button (not on Singles) that returns to `/downloads`, and a failure shows a toast so it can be pressed again. Tests: the `removeGroup` block in `downloads.test.ts`. The browser criterion is deferred to ticket 09's walk, since no browser was connected.
