use axum::Json;

use crate::{
    auth::middleware::AuthUser, dto::response::TranscodeProfileResponse, error::AppResult,
};

/// Static table, but kept behind auth so the surface matches the rest of /api.
pub async fn get_profiles(_auth: AuthUser) -> AppResult<Json<Vec<TranscodeProfileResponse>>> {
    Ok(Json(TranscodeProfileResponse::all()))
}
