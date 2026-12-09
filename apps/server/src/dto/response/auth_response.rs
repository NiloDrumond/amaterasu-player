use amaterasu_macros::api_type;
use chrono::{DateTime, Utc};
use serde::Serialize;
use uuid::Uuid;

use crate::db::entities::User;
use crate::dto::response::UserPreferences;

#[api_type("response/auth")]
#[derive(Debug, Serialize)]
pub struct CurrentUserResponse {
    /// What identifies the account on the client, such as on an Outbox entry.
    id: Uuid,
    name: String,
    email: String,
    role: String,
    preferences: UserPreferences,
}

/// What sign-in answers to the app: the session id it sends back as
/// `Authorization: Bearer`.
#[api_type("response/auth")]
#[derive(Debug, Serialize)]
pub struct SignInResponse {
    pub session_id: String,
}

/// A media token for the calling session, to append as `?token=` to stream,
/// download and cover URLs.
#[api_type("response/auth")]
#[derive(Debug, Serialize)]
pub struct MediaTokenResponse {
    pub token: String,
    pub expires_at: DateTime<Utc>,
}

impl From<User> for CurrentUserResponse {
    fn from(value: User) -> Self {
        Self {
            id: value.id,
            name: value.name,
            email: value.email,
            role: value.role,
            preferences: serde_json::from_value(value.preferences).unwrap_or_default(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exposes_the_user_id_so_the_client_can_stamp_its_outbox() {
        let user = User::new("Ana".into(), "ana@example.com".into(), "hash".into());
        let id = user.id.to_string();

        let json = serde_json::to_value(CurrentUserResponse::from(user)).unwrap();

        assert_eq!(json["id"], serde_json::Value::String(id));
    }
}
