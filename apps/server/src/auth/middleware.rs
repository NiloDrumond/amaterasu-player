use crate::{
    auth::{
        credential::{select_credential, SessionCredential},
        error::AuthError,
        media_token,
    },
    db::entities::{Session, User},
    error::{AppError, AppResult},
    repositories::SessionRepository,
    services::auth_service::AuthService,
    state::AppState,
};
use axum::{
    extract::{rejection::ExtensionRejection::MissingExtension, FromRequestParts, Request, State},
    middleware::Next,
    response::Response,
    Extension, RequestPartsExt,
};
use chrono::Utc;

#[derive(Debug, Clone)]
pub struct AuthUser {
    pub session: Session,
    pub user: User,
}

// Short-lived per-request enum; stack size difference is negligible compared to
// the heap allocation a Box would add on every authenticated request.
#[allow(clippy::large_enum_variant)]
#[derive(Debug, Clone)]
pub enum ExtractedSession {
    Valid(AuthUser),
    Invalid(AuthError),
}

impl<S> FromRequestParts<S> for AuthUser
where
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut axum::http::request::Parts,
        _state: &S,
    ) -> Result<Self, Self::Rejection> {
        let Extension(extracted_session) = parts
            .extract::<Extension<ExtractedSession>>()
            .await
            .map_err(|err| match err {
                MissingExtension(err) => AppError::Internal(anyhow::anyhow!(
                    "Missing Extension ExtractedSession for route {} that expected it. Err: {}",
                    parts.uri.path(),
                    err
                )),
                _ => AppError::Internal(anyhow::anyhow!(
                    "Failed to extract Extension ExtractedSession for route {}",
                    parts.uri.path()
                )),
            })?;
        match extracted_session {
            ExtractedSession::Valid(auth_user) => Ok(auth_user),
            ExtractedSession::Invalid(auth_error) => Err(AppError::Auth(auth_error)),
        }
    }
}

async fn extract_session(
    app_state: AppState,
    credential: Option<SessionCredential>,
) -> AppResult<ExtractedSession> {
    let Some(credential) = credential else {
        return Ok(ExtractedSession::Invalid(AuthError::MissingSession));
    };
    let session_id = match credential {
        SessionCredential::Cookie(id) | SessionCredential::Bearer(id) => id,
        SessionCredential::MediaToken(token) => {
            match media_token_session(&app_state, &token).await? {
                Some(id) => id,
                None => return Ok(ExtractedSession::Invalid(AuthError::InvalidMediaToken)),
            }
        }
    };

    let service = AuthService::new(app_state.db.clone());
    match service.validate_session(&session_id).await {
        Ok((session, user)) => Ok(ExtractedSession::Valid(AuthUser { session, user })),
        Err(AppError::Auth(auth_error)) => Ok(ExtractedSession::Invalid(auth_error)),
        Err(err) => Err(err),
    }
}

/// The live session a media token was minted for, if it is well formed, not
/// expired and its MAC matches one of its account's sessions.
async fn media_token_session(app_state: &AppState, token: &str) -> AppResult<Option<String>> {
    let Some(token) = media_token::read(token, Utc::now()) else {
        return Ok(None);
    };
    let session_ids =
        SessionRepository::find_live_ids_by_user(&app_state.db, token.user_id()).await?;
    let secret = app_state.server_identity.media_token_secret();
    Ok(token
        .session_among(secret, session_ids.iter().map(String::as_str))
        .map(str::to_owned))
}

pub async fn session_extractor(
    State(state): State<AppState>,
    request: Request,
    next: Next,
) -> AppResult<Response> {
    let (parts, body) = request.into_parts();
    let extracted_session = extract_session(state, select_credential(&parts)).await?;

    let mut request = Request::from_parts(parts, body);
    request.extensions_mut().insert(extracted_session);

    let response = next.run(request).await;

    Ok(response)
}

// NOTE: this is a middleware which its only purpose is to guarantee user authentication, even if
// the underlying route handler has no use for the user info
pub async fn auth_guard(_auth: AuthUser, request: Request, next: Next) -> AppResult<Response> {
    let response = next.run(request).await;
    Ok(response)
}

#[derive(Debug, Clone)]
pub struct AdminUser(pub AuthUser);

impl<S> FromRequestParts<S> for AdminUser
where
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut axum::http::request::Parts,
        state: &S,
    ) -> Result<Self, Self::Rejection> {
        let auth_user = AuthUser::from_request_parts(parts, state).await?;
        if auth_user.user.role != "admin" {
            return Err(AppError::Auth(AuthError::Forbidden));
        }
        Ok(AdminUser(auth_user))
    }
}

pub async fn admin_guard(_admin: AdminUser, request: Request, next: Next) -> AppResult<Response> {
    let response = next.run(request).await;
    Ok(response)
}
