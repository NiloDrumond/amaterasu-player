# 01: The server accepts replayed scrobbles

**What to build:** `POST /api/tracks/{id}/scrobble` takes an optional `clientPlayId` and `playedAt`. A repeated `clientPlayId` for a user does nothing and answers success. `playedAt` more than 5 minutes ahead or more than 90 days behind answers 400. A deleted track answers 404 on scrobble and on favourite, and a deleted context album or playlist is recorded as no context. Source: `spec.md`, "Server: scrobble", and `docs/adr/0001-client-ids-for-replayed-scrobbles.md`.

The migration adds a nullable `client_play_id` column and a partial unique index on `(user_id, client_play_id)`. Create it with `sqlx migrate add`. It must be safe against production data and the running server.

A client that sends neither field behaves exactly as today.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] A scrobble with neither field behaves as before
- [x] A repeated `clientPlayId` adds no row and answers success
- [x] Two users can use the same `clientPlayId`
- [x] `playedAt` boundaries are unit tested at 5 minutes ahead and 90 days behind
- [x] A deleted track answers 404, and is not logged as a database error
- [x] Favouriting a deleted track answers 404
- [x] A deleted context album or playlist records the play with no context
- [x] Bindings are regenerated
- [x] Checked against a real server and database, including the migration on a database with existing plays
- [x] `mise run check` is at 0 errors and 0 warnings
