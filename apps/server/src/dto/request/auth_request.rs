use amaterasu_macros::api_type;
use garde::Validate;
use serde::{Deserialize, Serialize};

use crate::dto::response::UserPreferences;

#[api_type("request/auth")]
#[derive(Serialize, Deserialize, Validate)]
pub struct RegisterEmailParams {
    #[garde(email)]
    pub email: String,
    #[garde(length(min = 1, max = 100))]
    pub name: String,
    #[garde(length(min = 6, max = 100))]
    pub password: String,
}

#[api_type("request/auth")]
#[derive(Serialize, Deserialize, Validate)]
pub struct SignInEmailParams {
    #[garde(email)]
    pub email: String,
    #[garde(length(min = 6, max = 100))]
    pub password: String,
    /// Which client is signing in. Only the app asks for the session id in
    /// the body; the browser keeps it in its HttpOnly cookie alone. A value
    /// this Server does not know counts as absent, so it signs in as the browser.
    #[garde(skip)]
    #[serde(default, with = "known_client_or_none")]
    #[ts(optional, as = "Option<SignInClient>")]
    pub client: Option<SignInClient>,
}

#[api_type("request/auth")]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SignInClient {
    /// The packaged app, which talks to the Server cross-site and sends the
    /// session back as `Authorization: Bearer`.
    App,
}

mod known_client_or_none {
    use super::SignInClient;
    use serde::{Deserialize, Deserializer, Serialize, Serializer};

    pub fn serialize<S: Serializer>(
        client: &Option<SignInClient>,
        serializer: S,
    ) -> Result<S::Ok, S::Error> {
        client.serialize(serializer)
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<Option<SignInClient>, D::Error> {
        let value = Option::<serde_json::Value>::deserialize(deserializer)?;
        Ok(value.and_then(|value| serde_json::from_value(value).ok()))
    }
}

#[api_type("request/auth")]
#[derive(Serialize, Deserialize, Validate)]
pub struct ResetPasswordParams {
    #[garde(length(min = 6, max = 100))]
    pub password: String,
}

#[api_type("request/auth")]
#[derive(Serialize, Deserialize, Validate)]
pub struct UpdatePreferencesParams {
    #[garde(skip)]
    pub preferences: UserPreferences,
}
