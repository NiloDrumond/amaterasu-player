# 03: Offline favourites stick

**What to build:** A favourite change that gets no response keeps its optimistic state with no toast, waits in the Outbox, survives a reload, and overrides the server's value on replay. Only the last change per account and track is sent. Source: `spec.md`, "Favourites".

On start, the Outbox seeds the favourite overrides from the current account's entries, because overrides live in memory and a snapshot's `favorite` value goes stale. If a replayed favourite is dropped, its override is cleared. Any other failure reverts and toasts as today.

**Blocked by:** 02

**Status:** resolved

- [x] Toggling repeatedly leaves one entry, the last action
- [x] A toggle with no response keeps the heart and shows no toast
- [x] A toggle answered with an error reverts and toasts
- [x] Overrides are seeded on start, for the current account only
- [x] A dropped entry clears its override
- [x] In the browser, a favourite made during a real outage survives a reload and reaches `track_favorites` once the server returns
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

**2026-12-04, implementation.** `OutboxEntry` gained `FavoriteOutboxEntry` (`kind: 'favorite'`, `account`, `trackId`, `favorite`) in `records.ts`. `Outbox.favorite(trackId, favorite)` in `apps/web/src/lib/state/outbox.ts` sets the override, sends the change, and answers the error to show. With no response it keeps the override and queues the change in place of any waiting for the same account and track, using list and delete, so the store needed no replace op. A change that is sent also deletes a waiting one for that track, so an older offline change cannot overwrite it on replay. Any other answer clears the override and the button toasts. Replay sends favourite entries in order with the plays by the same answer table. It seeds the overrides from the current account's favourite entries before sending, so every launch, including a reload, shows them. A dropped entry clears its override. The overrides and the favourite sender are injected. The protected layout passes `setFavoriteOverride`/`clearFavoriteOverride` and puts the Outbox in context (`setOutbox`/`getOutbox`). `FavoriteButton` calls it, and outside the shell it falls back to a direct send that reverts on failure. Tests are in `outbox.test.ts`.

The browser box is left unticked because no signed-in session was available. Ticket 04 walks it in `docs/outbox-checklist.md`.

**2026-12-04, browser walk (ticket 04).** The browser box was walked against the built image with a real outage. See `docs/outbox-checklist.md`, "Favourites". Three offline toggles left one entry, the heart survived an offline cold load, and the change reached `track_favorites` once when the server returned. Defect 1 there, a 502 from a proxy reverting a favourite, is recorded for a decision and does not reopen this ticket.
