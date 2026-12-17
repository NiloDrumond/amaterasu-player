-- The Server's lifelong identity: one row, never regenerated.
-- `singleton` pins the table to a single row. The insert only runs when the
-- row is missing, so running this again leaves an existing identity alone.
-- gen_random_uuid() is core since PostgreSQL 13 and draws from the strong
-- random source, so no extension is needed. The media-token secret is
-- 64 bytes built from four of them (488 random bits).
CREATE TABLE IF NOT EXISTS server_identity (
    singleton boolean PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    instance_id uuid NOT NULL,
    media_token_secret bytea NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO server_identity (instance_id, media_token_secret)
VALUES (
    gen_random_uuid(),
    decode(
        replace(
            gen_random_uuid()::text
            || gen_random_uuid()::text
            || gen_random_uuid()::text
            || gen_random_uuid()::text,
            '-',
            ''
        ),
        'hex'
    )
)
ON CONFLICT (singleton) DO NOTHING;
