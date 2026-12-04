# Outbox

**Status:** ready-for-agent

## Problem Statement

Listening offline leaves no trace. A scrobble with no server is silently lost, so a flight's worth of plays never reaches the listener's history, and the home page's sections drift from what they actually played. Favouriting a track offline fails with a toast and the heart reverts, even though the listener's intent is clear.

The object store for queued mutations exists, but nothing writes to it. The server could not use it anyway: a scrobble takes no time, so a replay would land every play at the moment of reconnection. A replay whose response was lost would count twice, because nothing in `track_plays` identifies a play. A replay for a deleted track answers 500, which reads as a temporary failure and would be retried forever.

## Solution

Plays and favourite changes made with no server wait in the Outbox and are sent once the server can be reached, with no action from the listener. A play lands at the time it happened and counts once however many times it is sent. A favourite change shows straight away, survives a reload, and wins over the server's value. An entry the server can never accept is dropped, so it cannot block the rest. Entries belong to the account that made them.

## User Stories

1. As a listener with no connection, I want my plays recorded, so that my listening history stays complete.
2. As a listener, I want a replayed play to land at the time I listened, so that a flight's listening doesn't collapse into one moment.
3. As a listener whose home server went down while my device stayed connected, I want my plays kept too, so that this doesn't depend on my device reporting a network change.
4. As a listener, I want my plays sent by themselves once the server is back, so that I have nothing to do.
5. As a listener who was never in a stale session, I want a mid-session outage's plays sent too, so that replay doesn't depend on how the outage began.
6. As a listener reopening the app, I want waiting plays sent on launch, so that they don't wait for a network change.
7. As a listener, I want a play to count once even if the answer to its replay was lost, so that my play counts stay true.
8. As a listener with no connection, I want a favourite to take effect straight away and stay, so that I don't have to redo it later.
9. As a listener, I want a favourite made offline to survive a reload, so that the heart doesn't flip back.
10. As a listener who toggles a favourite several times offline, I want only my last choice sent, so that the server ends up where I left it.
11. As a listener, I want my offline favourite to win over the server's value, so that my most recent action is what sticks.
12. As a listener, I want a change for a track deleted from the server dropped quietly, so that it doesn't block everything behind it.
13. As a listener, I want a play from a deleted album or playlist still recorded, so that I only lose the context, not the play.
14. As a listener whose session expired, I want my waiting entries kept, so that signing in again sends them.
15. As a listener on a shared device, I want my plays sent only as me, so that they are never credited to the next account.
16. As a listener, I want a server that is answering errors not to lose my entries, so that a server still starting up costs nothing.
17. As a listener, I want an idle app with nothing waiting to send no extra requests, so that it doesn't waste battery.
18. As an operator, I want a client's `playedAt` validated, so that a wrong device clock cannot rewrite history.
19. As an operator, I want a replay for a deleted track not logged as a database failure, so that the logs only show real problems.
20. As an operator, I want the migration to be safe against production data, so that rolling it out cannot fail on existing rows.

## Implementation Decisions

### Language

Terms follow `GLOSSARY.md`: Outbox. The client id is explained in `docs/adr/0001-client-ids-for-replayed-scrobbles.md`.

### Server: scrobble

- `ScrobbleParams` gains optional `clientPlayId` and `playedAt`. Both are optional, so a client without them behaves as today.
- `track_plays` gains a nullable `client_play_id` column with a partial unique index on `(user_id, client_play_id)` where it is not null. Existing rows stay null, so the migration cannot conflict with them.
- An insert carrying a `clientPlayId` that already exists for that user does nothing and answers success, so a replay is safe.
- `playedAt` is validated as no more than 5 minutes ahead of the server and no more than 90 days behind it. Outside that it answers 400. Absent, the database default applies.
- A deleted track answers 404 on scrobble and on favourite. Today these are foreign key errors, which answer 500 and are logged as database failures.
- A context album or playlist that no longer exists is recorded as no context. The play is kept.
- Unfavouriting is already idempotent and needs no change. Favouriting already does nothing on conflict.

### Web: the Outbox

- The `outbox` object store from schema version 1 is used as it stands, so there is no version bump. It joins the offline store's interface and its in-memory double.
- Every entry is stamped with the id of the account that made it.
- A state class owns replay, with connectivity, visibility, timer and senders injected, in the shape of `SessionRecheck`. It is separate from `SessionRecheck`, which runs only during a stale session and would miss a mid-session outage.
- The protected shell starts it and tells it the current user. Clear-all and signing out do not touch entries.
- Triggers: launch, a connectivity transition to online, the tab becoming visible, and a 30 second timer while the tab is visible. The timer runs only while entries wait for the current user, and all triggers do nothing otherwise.
- One replay runs at a time, and a trigger during one is ignored.
- There is no interface for the Outbox. No count, no badge.

### What enters the Outbox

- A mutation is queued only when it gets no response. That is `status === null`, or a gateway error (502, 503 or 504), which is a proxy in front of the server saying it cannot reach it. The image runs nginx in front of the server and many installs add their own reverse proxy, so a server that is down or restarting often answers 502 rather than dropping the connection. This is the same reading as the auth guard's, through `isGatewayFailure`. `navigator.onLine` is not a signal, as it reports true on a LAN with the server down.
- A live failure with any other status, including a plain 500, behaves as it does today.

### Scrobbles

- Every scrobble gets a client-generated `clientPlayId` and records the moment the threshold was crossed.
- A live attempt sends the id with no `playedAt`, so normal history keeps server time and a wrong device clock cannot affect it.
- If that attempt gets no response, the entry is queued with the id and the time. A replay sends both, so a live attempt whose response was lost still counts once.

### Favourites

- The Outbox holds at most one favourite entry per account and track. A new change replaces the old one, so only the last action is sent.
- A toggle with no response keeps the optimistic override, with no toast.
- On start, the Outbox seeds the favourite overrides from the current account's entries, so a reload keeps the heart.
- If a replayed favourite is dropped, its override is cleared.
- Any other failure reverts and toasts as today.

### Replay

Replay takes the current account's entries, oldest first.

| Answer | Action |
|---|---|
| 2xx | Drop the entry, carry on |
| 401 | Keep the entry, stop this replay |
| Any other 4xx | Drop the entry, carry on |
| 5xx (gateway errors included) or no response | Keep the entry, stop this replay |

- Entries for another account stay on the device until that account signs in. An entry too old by then answers 400 and is dropped.
- A dropped entry is logged through the existing client logger rather than shown.

## Testing Decisions

A good test exercises external behaviour through a public interface, with expected values taken from this spec rather than recomputed the way the code does.

- **`playedAt` validation (server, unit).** The boundaries at 5 minutes ahead and 90 days behind, and absent. Prior art: the unit tests beside the server's modules.
- **Replay (web, unit).** Each trigger, nothing when empty, one replay at a time, hidden tab not ticking, each row of the answer table, oldest first, and another account's entries left alone. Prior art: `session-recheck.test.ts`.
- **Queueing (web, unit).** Queued on null or a gateway error only, a 500 not queued, a live scrobble sending no `playedAt`, a replay sending both, and the same id on both.
- **Favourites (web, unit).** The last action wins, overrides are seeded on start, and a dropped entry clears its override.

The repo has no DB-backed handler tests, and this spec does not add any. The insert conflict, the 404s and the missing-context case are checked against a real server during the browser walkthrough, recorded in `docs/outbox-checklist.md`, with a real outage, including a lost response.

## Out of Scope

- Queueing playlist mutations. They stay rejected offline.
- Queueing anything other than plays and favourite changes.
- An interface for pending entries.
- Queueing a live failure that got a response from the server, such as a 500. A gateway error counts as no response, not as a response.
- The Downloads view. See `.scratch/downloads-view/spec.md`.
- Bulk replay endpoints. Entries go one at a time.

## Further Notes

- The new migration must be created with `sqlx migrate add`, and must stay backward compatible with the running server.
- The 90 day and 30 second values are constants, not preferences.
- Removing a Download does not affect the Outbox. A replay needs nothing but the track id.
