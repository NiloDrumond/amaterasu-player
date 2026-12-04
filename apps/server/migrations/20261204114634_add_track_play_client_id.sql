-- A client-generated id per play, so a replayed scrobble counts once.
-- Nullable: existing rows and clients that send no id stay null, and nulls
-- never conflict under the partial index below.
ALTER TABLE track_plays ADD COLUMN client_play_id uuid;

CREATE UNIQUE INDEX idx_track_plays_user_client_play ON track_plays (
    user_id, client_play_id
)
WHERE client_play_id IS NOT NULL;
