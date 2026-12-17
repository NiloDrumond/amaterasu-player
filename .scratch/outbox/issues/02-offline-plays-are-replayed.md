# 02: Offline plays are kept and replayed

**What to build:** A scrobble that gets no response waits in the Outbox, stamped with the account that made it, and is sent by itself once the server can be reached, landing at the time it happened. Source: `spec.md`, "Web: the Outbox", "What enters the Outbox", "Scrobbles" and "Replay".

A state class owns replay, with connectivity, visibility, timer and senders injected, in the shape of `SessionRecheck` but separate from it. That class runs only during a stale session, and a mid-session outage must replay too. The protected shell starts it and tells it the current user.

Triggers are launch, a connectivity transition to online, the tab becoming visible, and a 30 second timer while the tab is visible, and only while entries wait for the current user. One replay runs at a time, oldest first. There is no interface for it.

Every scrobble gets a `clientPlayId`. A live attempt sends no `playedAt`, and a replay sends both. Replay follows the spec's answer table: a 2xx or other 4xx drops the entry, a 401, 5xx or no response keeps it and stops.

**Blocked by:** 01

**Status:** resolved

- [x] The outbox joins the offline store's interface and in-memory double, with no schema version bump
- [x] Only a null status queues a scrobble
- [x] A live attempt sends no `playedAt`, and the replay uses the same `clientPlayId`
- [x] Each trigger starts a replay, and nothing happens with no entries for this account
- [x] A hidden tab does not tick
- [x] One replay runs at a time, oldest first
- [x] Each row of the answer table behaves as specified
- [x] Another account's entries stay on the device and are not sent
- [x] Sign-out and clear-all leave entries alone
- [x] In the browser, plays during a real outage land in `track_plays` at their real times, once the server returns, with no action
- [x] In the browser, a mid-session outage with `navigator.onLine` true replays too
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

**2026-12-04, implementation.** `Outbox` in `apps/web/src/lib/state/outbox.ts` (tests in `outbox.test.ts`) owns queueing and replay. The store gained `addOutboxEntry`, `listOutbox(account)` and `deleteOutboxEntry` on `OfflineStore`, `MemoryOfflineStore` and `IdbOfflineStore`, with `DB_VERSION` still 1. Entries are stamped with the account's id, which `CurrentUserResponse` gained for this (a cached profile from before it is ignored until the next online load caches it again). The first cut used the email, before review asked for the id the spec names. `clientPlayId` comes from `uuidV4` in `apps/web/src/lib/utils/uuid.ts`, because `crypto.randomUUID` is missing on a plain-HTTP LAN origin. `PlayerState` takes a `Scrobbler`, and the protected layout passes `outbox.scrobble`.

The two browser boxes are left unticked. Both dev servers ran, but the browser had no session, and the only test credentials in the project (the commented-out admin in `apps/server/.env.example`) are rejected by the local database's existing admin. The agent does not sign in with a real password. Ticket 04 walks both in `docs/outbox-checklist.md`.

**2026-12-04, browser walk (ticket 04).** Both browser boxes were walked against the built image with a real outage. See `docs/outbox-checklist.md`, "Plays". Three plays made with the app stopped landed in `track_plays` at their real times when the 30 second timer replayed them, with `navigator.onLine` true and no action.
