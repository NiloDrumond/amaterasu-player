use std::net::{IpAddr, SocketAddr};
use std::sync::LazyLock;

use axum::{
    extract::{ConnectInfo, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Extension, Json,
};
use axum_extra::extract::cookie::{Cookie, CookieJar};
use axum_valid::Garde;
use chrono::{Duration, Utc};

use crate::{
    auth::{media_token, AuthUser, ExtractedSession, SESSION_COOKIE_NAME, SESSION_DURATION_HOURS},
    dto::{
        request::{SignInClient, SignInEmailParams, UpdatePreferencesParams},
        response::{CurrentUserResponse, MediaTokenResponse, SignInResponse},
    },
    error::AppResult,
    repositories::UserRepository,
    services::auth_service::AuthService,
    state::AppState,
};

fn real_client_ip(
    headers: &HeaderMap,
    connect_info: &ConnectInfo<SocketAddr>,
    trust_proxy: bool,
) -> IpAddr {
    if trust_proxy {
        if let Some(ip) = headers
            .get("x-forwarded-for")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.split(',').next())
            .and_then(|s| s.trim().parse::<IpAddr>().ok())
        {
            return ip;
        }
        if let Some(ip) = headers
            .get("x-real-ip")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.trim().parse::<IpAddr>().ok())
        {
            return ip;
        }
    }
    connect_info.0.ip()
}

/// Whether the original client request reached us over HTTPS. The server always
/// listens on plain HTTP behind nginx, so we rely on the `X-Forwarded-Proto`
/// header (set by the proxy chain) when proxy headers are trusted. This decides
/// the session cookie's `Secure` flag: a `Secure` cookie is silently dropped by
/// browsers over HTTP, so we must not set it unless the request was HTTPS.
/// HTTPS deployments still get a hardened `Secure` cookie; plain-HTTP/LAN setups
/// can still log in.
fn request_is_secure(headers: &HeaderMap, trust_proxy: bool) -> bool {
    if !trust_proxy {
        return false;
    }
    headers
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.split(',').next())
        .map(|s| s.trim().eq_ignore_ascii_case("https"))
        .unwrap_or(false)
}

pub async fn sign_in_email(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Extension(session): Extension<ExtractedSession>,
    Garde(Json(body)): Garde<Json<SignInEmailParams>>,
) -> AppResult<impl IntoResponse> {
    let ip = real_client_ip(&headers, &ConnectInfo(addr), state.trust_proxy_headers);
    let service = AuthService::new(state.db.clone());
    if let ExtractedSession::Valid(auth_user) = session {
        service.delete_session(&auth_user.session.id).await;
    }
    let session = service
        .sign_in_email(&body.email, &body.password, Some(ip))
        .await?;

    Ok(signed_in(
        session.id,
        body.client,
        request_is_secure(&headers, state.trust_proxy_headers),
    ))
}

/// The answer to a successful sign-in. The cookie is set for every client; a
/// cross-site cookie is never stored, so it costs the app nothing.
fn signed_in(session_id: String, client: Option<SignInClient>, secure: bool) -> Response {
    let max_age = SESSION_DURATION_HOURS * 60 * 60;
    let cookie = Cookie::build((SESSION_COOKIE_NAME, session_id.clone()))
        .path("/")
        .http_only(true)
        .secure(secure)
        .same_site(axum_extra::extract::cookie::SameSite::Lax)
        .max_age(time::Duration::seconds(max_age as i64));

    let jar = CookieJar::new().add(cookie);
    match client {
        Some(SignInClient::App) => (jar, Json(SignInResponse { session_id })).into_response(),
        None => jar.into_response(),
    }
}

pub async fn sign_out(
    State(state): State<AppState>,
    headers: HeaderMap,
    auth_user: AuthUser,
) -> AppResult<impl IntoResponse> {
    let service = AuthService::new(state.db.clone());
    service.delete_session(&auth_user.session.id).await;

    let cookie = Cookie::build((SESSION_COOKIE_NAME, ""))
        .path("/")
        .http_only(true)
        .secure(request_is_secure(&headers, state.trust_proxy_headers))
        .same_site(axum_extra::extract::cookie::SameSite::Lax)
        .max_age(time::Duration::ZERO);

    Ok(CookieJar::new().add(cookie))
}

/// The media-token TTL, read once. `MEDIA_TOKEN_TTL_SECS` shortens it in a
/// dev build only; see [`media_token::ttl_from`].
static MEDIA_TOKEN_TTL: LazyLock<Duration> = LazyLock::new(|| {
    let ttl = media_token::ttl_from(std::env::var("MEDIA_TOKEN_TTL_SECS").ok().as_deref());
    if ttl != media_token::MEDIA_TOKEN_TTL {
        tracing::warn!(
            seconds = ttl.num_seconds(),
            "Media tokens use a shortened dev-build TTL"
        );
    }
    ttl
});

/// Mints a media token for the session the request is authenticated by.
pub async fn mint_media_token(
    State(state): State<AppState>,
    auth_user: AuthUser,
) -> Json<MediaTokenResponse> {
    let minted = media_token::mint(
        state.server_identity.media_token_secret(),
        auth_user.user.id,
        &auth_user.session.id,
        Utc::now(),
        *MEDIA_TOKEN_TTL,
    );
    Json(MediaTokenResponse {
        token: minted.token,
        expires_at: minted.expires_at,
    })
}

pub async fn get_current_user(auth_user: AuthUser) -> Json<CurrentUserResponse> {
    Json(auth_user.user.into())
}

pub async fn update_preferences(
    State(state): State<AppState>,
    auth_user: AuthUser,
    Garde(Json(body)): Garde<Json<UpdatePreferencesParams>>,
) -> AppResult<StatusCode> {
    let prefs =
        serde_json::to_value(body.preferences).expect("UserPreferences is always serializable");
    UserRepository::update_preferences(&state.db, auth_user.user.id, &prefs).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{body::to_bytes, http::header};

    async fn sign_in_as(body: serde_json::Value) -> (Option<String>, Vec<u8>) {
        let params: SignInEmailParams = serde_json::from_value(body).unwrap();
        let response = signed_in("s3ss10n".to_owned(), params.client, false);
        let cookie = response
            .headers()
            .get(header::SET_COOKIE)
            .map(|v| v.to_str().unwrap().to_owned());
        let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        (cookie, body.to_vec())
    }

    #[tokio::test]
    async fn the_browser_gets_the_cookie_and_an_empty_body() {
        let (cookie, body) =
            sign_in_as(serde_json::json!({ "email": "a@b.co", "password": "secret1" })).await;

        assert!(cookie.unwrap().starts_with("SESSION=s3ss10n;"));
        assert!(body.is_empty());
    }

    #[tokio::test]
    async fn the_app_gets_the_session_id_in_the_body_and_the_cookie_too() {
        let (cookie, body) = sign_in_as(
            serde_json::json!({ "email": "a@b.co", "password": "secret1", "client": "app" }),
        )
        .await;

        assert!(cookie.unwrap().starts_with("SESSION=s3ss10n;"));
        let body: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(body, serde_json::json!({ "sessionId": "s3ss10n" }));
    }

    #[test]
    fn an_unknown_client_is_rejected() {
        let parsed = serde_json::from_value::<SignInEmailParams>(
            serde_json::json!({ "email": "a@b.co", "password": "secret1", "client": "tv" }),
        );
        assert!(parsed.is_err());
    }
}
