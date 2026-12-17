# Client ids for replayed scrobbles

The outbox replays scrobbles over an unreliable connection, so a play can be sent twice when the answer to the first attempt is lost, and `track_plays` had nothing that identified a play. We gave every scrobble a client-generated id, stored in a nullable `client_play_id` column with a partial unique index on `(user_id, client_play_id)`, and a repeat is accepted and ignored.

## Considered Options

- **A unique key on `(user_id, track_id, played_at)`.** Needs no new column, but the migration could fail on rows already in production, and live plays use server time, so a live attempt and its replay would not match anyway.
- **Accept the occasional double count.** Simplest, but play counts drive the home page's sections, and offline replay is exactly when responses get lost.
