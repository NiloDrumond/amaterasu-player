# 04: A group can be removed in one action

**What to build:** A listener can remove a Download Group. Each member goes unless another group lists it or it was downloaded on its own, then the group record, then its cover unless something else still uses it. A group still downloading stops, and a cancelled download writes no record. Source: `spec.md`, "Removal".

The queue needs a way to cancel a track's queued or running download. Bytes are deleted before the record, as `remove()` already does.

**Blocked by:** 01, 03

**Status:** ready-for-agent

- [ ] A track another group lists survives
- [ ] A track with a null `groupId` survives, and shows as a Single afterwards
- [ ] A track only this group wanted is deleted, record and bytes
- [ ] A cover still in use survives
- [ ] Removing a group mid-download cancels it, and no record appears afterwards
- [ ] A failed delete can be retried and orphans no bytes
- [ ] In the browser, removing an album that shares a track with a downloaded playlist keeps that track in OPFS
- [ ] `mise run check` is at 0 errors and 0 warnings
