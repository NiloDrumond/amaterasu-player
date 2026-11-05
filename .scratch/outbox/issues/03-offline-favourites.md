# 03: Offline favourites stick

**What to build:** A favourite change that gets no response keeps its optimistic state with no toast, waits in the Outbox, survives a reload, and overrides the server's value on replay. Only the last change per account and track is sent. Source: `spec.md`, "Favourites".

On start, the Outbox seeds the favourite overrides from the current account's entries, because overrides live in memory and a snapshot's `favorite` value goes stale. If a replayed favourite is dropped, its override is cleared. Any other failure reverts and toasts as today.

**Blocked by:** 02

**Status:** ready-for-agent

- [ ] Toggling repeatedly leaves one entry, the last action
- [ ] A toggle with no response keeps the heart and shows no toast
- [ ] A toggle answered with an error reverts and toasts
- [ ] Overrides are seeded on start, for the current account only
- [ ] A dropped entry clears its override
- [ ] In the browser, a favourite made during a real outage survives a reload and reaches `track_favorites` once the server returns
- [ ] `mise run check` is at 0 errors and 0 warnings
