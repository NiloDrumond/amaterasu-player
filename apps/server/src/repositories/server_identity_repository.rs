use sqlx::PgExecutor;

use crate::{db::entities::ServerIdentity, error::AppResult};

pub struct ServerIdentityRepository;

impl ServerIdentityRepository {
    /// The single identity row, which the migrations create.
    pub async fn get(executor: impl PgExecutor<'_>) -> AppResult<ServerIdentity> {
        let row = sqlx::query!(
            r#"
SELECT
    instance_id,
    media_token_secret
FROM server_identity
WHERE singleton
"#
        )
        .fetch_one(executor)
        .await?;

        Ok(ServerIdentity::new(row.instance_id, row.media_token_secret))
    }
}
