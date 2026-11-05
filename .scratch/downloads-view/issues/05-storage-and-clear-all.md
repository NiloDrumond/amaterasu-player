# 05: Storage totals and clear-all

**What to build:** The Downloads page shows the total space in use and a size per group, and offers a clear-all action that asks first. Clear-all cancels the queue, deletes all records, groups and covers, and walks the OPFS directory. It leaves the outbox alone. Source: `spec.md`, "Clear-all and accounting".

The total comes from what the blob store holds, not from summing records. A killed download leaves a 0-byte stub with no record, so clear-all cannot work from the records.

**Blocked by:** 04

**Status:** ready-for-agent

- [ ] The total reflects stored bytes that have no record
- [ ] A group's size sums its members' recorded bytes
- [ ] Clear-all removes stored bytes with no record
- [ ] Clear-all cancels running and queued downloads
- [ ] Clear-all leaves the outbox untouched
- [ ] Clear-all needs a confirmation, and cancelling it changes nothing
- [ ] In the browser, after a killed download and a clear-all, the OPFS directory is empty
- [ ] `mise run check` is at 0 errors and 0 warnings
