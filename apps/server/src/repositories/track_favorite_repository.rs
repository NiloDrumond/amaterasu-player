use sqlx::PgExecutor;
use uuid::Uuid;

use crate::error::{AppError, AppResult};

pub struct TrackFavoriteRepository;

impl TrackFavoriteRepository {
    /// Marks a track as favorited by the user. Idempotent: a second call is a
    /// no-op. Returns true if a new row was inserted. A track that no longer
    /// exists is `NotFound`.
    pub async fn favorite(
        executor: impl PgExecutor<'_>,
        user_id: Uuid,
        track_id: Uuid,
    ) -> AppResult<bool> {
        let row = sqlx::query!(
            r#"
            WITH track AS (
                SELECT id FROM tracks WHERE id = $2
            ),
            inserted AS (
                INSERT INTO track_favorites (user_id, track_id)
                SELECT $1, track.id FROM track
                ON CONFLICT (user_id, track_id) DO NOTHING
                RETURNING 1
            )
            SELECT
                EXISTS (SELECT 1 FROM track) AS "track_exists!",
                EXISTS (SELECT 1 FROM inserted) AS "inserted!"
            "#,
            user_id,
            track_id,
        )
        .fetch_one(executor)
        .await?;
        if !row.track_exists {
            return Err(AppError::NotFound);
        }
        Ok(row.inserted)
    }

    /// Removes a track from the user's favorites. Returns true if a row was
    /// deleted.
    pub async fn unfavorite(
        executor: impl PgExecutor<'_>,
        user_id: Uuid,
        track_id: Uuid,
    ) -> AppResult<bool> {
        let result = sqlx::query!(
            r#"
            DELETE FROM track_favorites
            WHERE user_id = $1 AND track_id = $2
            "#,
            user_id,
            track_id,
        )
        .execute(executor)
        .await?;
        Ok(result.rows_affected() > 0)
    }

    /// Returns the subset of `track_ids` that the user has favorited.
    pub async fn favorited_track_ids(
        executor: impl PgExecutor<'_>,
        user_id: Uuid,
        track_ids: &[Uuid],
    ) -> AppResult<Vec<Uuid>> {
        if track_ids.is_empty() {
            return Ok(Vec::new());
        }
        let rows = sqlx::query!(
            r#"
            SELECT track_id
            FROM track_favorites
            WHERE user_id = $1 AND track_id = ANY($2)
            "#,
            user_id,
            track_ids,
        )
        .fetch_all(executor)
        .await?;
        Ok(rows.into_iter().map(|r| r.track_id).collect())
    }

    /// Every track the user has favorited, oldest favourite first.
    pub async fn list_track_ids(
        executor: impl PgExecutor<'_>,
        user_id: Uuid,
    ) -> AppResult<Vec<Uuid>> {
        let rows = sqlx::query!(
            r#"
            SELECT track_id
            FROM track_favorites
            WHERE user_id = $1
            ORDER BY created_at, track_id
            "#,
            user_id,
        )
        .fetch_all(executor)
        .await?;
        Ok(rows.into_iter().map(|r| r.track_id).collect())
    }
}
