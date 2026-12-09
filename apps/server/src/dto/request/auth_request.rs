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
    /// the body; the browser keeps it in its HttpOnly cookie alone.
    #[garde(skip)]
    #[serde(default)]
    #[ts(optional)]
    pub client: Option<SignInClient>,
}

#[api_type("request/auth")]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SignInClient {
    /// The packaged app, which talks to the Server cross-site and sends the
    /// session back as `Authorization: Bearer`.
    App,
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
