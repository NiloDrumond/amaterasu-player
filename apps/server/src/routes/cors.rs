use axum::http::{header, HeaderValue, Method};
use tower_http::cors::{AllowCredentials, CorsLayer};

/// Where the packaged app serves the web bundle from. Every request it makes
/// to the Server is cross-site.
const APP_ORIGIN: &str = "https://localhost";

/// Builds the CORS layer from `CORS_ALLOWED_ORIGINS`.
///
/// The app's origin is always allowed, so forgetting a setting cannot break
/// the app. It never gets credentials: the app authenticates with a bearer
/// header, and a page served at `https://localhost` must not ride a browser's
/// session cookie for this Server. Configured origins keep credentials.
pub fn cors_layer(configured_origins: Option<&str>) -> CorsLayer {
    let app_origin = HeaderValue::from_static(APP_ORIGIN);
    let mut allowed: Vec<HeaderValue> = configured_origins
        .unwrap_or_default()
        .split(',')
        .filter_map(|o| o.trim().parse().ok())
        .filter(|o| *o != app_origin)
        .collect();
    allowed.push(app_origin.clone());

    CorsLayer::new()
        .allow_origin(allowed)
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
        ])
        .allow_headers([header::CONTENT_TYPE, header::AUTHORIZATION])
        .allow_credentials(AllowCredentials::predicate(move |origin, _| {
            *origin != app_origin
        }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::Body,
        http::{HeaderMap, Request},
        routing::get,
        Router,
    };
    use tower::ServiceExt;

    const APP_ORIGIN: &str = "https://localhost";

    async fn preflight(configured: Option<&str>, origin: &str, headers: &str) -> HeaderMap {
        let app = Router::new()
            .route("/api/auth/me", get(|| async { "ok" }))
            .layer(cors_layer(configured));
        let request = Request::builder()
            .method(Method::OPTIONS)
            .uri("/api/auth/me")
            .header(header::ORIGIN, origin)
            .header(header::ACCESS_CONTROL_REQUEST_METHOD, "GET")
            .header(header::ACCESS_CONTROL_REQUEST_HEADERS, headers)
            .body(Body::empty())
            .unwrap();
        app.oneshot(request).await.unwrap().headers().clone()
    }

    fn allowed_origin(headers: &HeaderMap) -> Option<&str> {
        headers
            .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
            .map(|v| v.to_str().unwrap())
    }

    fn allows_credentials(headers: &HeaderMap) -> bool {
        headers
            .get(header::ACCESS_CONTROL_ALLOW_CREDENTIALS)
            .is_some_and(|v| v == "true")
    }

    fn allowed_headers(headers: &HeaderMap) -> String {
        headers
            .get(header::ACCESS_CONTROL_ALLOW_HEADERS)
            .map(|v| v.to_str().unwrap().to_ascii_lowercase())
            .unwrap_or_default()
    }

    #[tokio::test]
    async fn the_app_origin_is_allowed_without_credentials_when_none_are_configured() {
        let headers = preflight(None, APP_ORIGIN, "authorization").await;

        assert_eq!(allowed_origin(&headers), Some(APP_ORIGIN));
        assert!(!allows_credentials(&headers));
    }

    #[tokio::test]
    async fn the_app_origin_is_allowed_without_credentials_beside_configured_origins() {
        let headers = preflight(
            Some("https://music.example.com"),
            APP_ORIGIN,
            "authorization",
        )
        .await;

        assert_eq!(allowed_origin(&headers), Some(APP_ORIGIN));
        assert!(!allows_credentials(&headers));
    }

    #[tokio::test]
    async fn the_app_origin_never_gets_credentials_even_when_configured() {
        let headers = preflight(Some("https://localhost"), APP_ORIGIN, "authorization").await;

        assert_eq!(allowed_origin(&headers), Some(APP_ORIGIN));
        assert!(!allows_credentials(&headers));
    }

    #[tokio::test]
    async fn configured_origins_keep_their_credentials() {
        let configured = "https://music.example.com, https://dev.example.com";
        let headers = preflight(Some(configured), "https://dev.example.com", "content-type").await;

        assert_eq!(allowed_origin(&headers), Some("https://dev.example.com"));
        assert!(allows_credentials(&headers));
    }

    #[tokio::test]
    async fn an_unlisted_origin_is_not_allowed() {
        let headers = preflight(
            Some("https://music.example.com"),
            "https://evil.example.com",
            "authorization",
        )
        .await;

        assert_eq!(allowed_origin(&headers), None);
    }

    #[tokio::test]
    async fn authorization_and_content_type_are_allowed_for_every_allowed_origin() {
        let configured = Some("https://music.example.com");
        for origin in [APP_ORIGIN, "https://music.example.com"] {
            let headers = preflight(configured, origin, "authorization, content-type").await;
            let allowed = allowed_headers(&headers);

            assert!(allowed.contains("authorization"), "{origin}: {allowed}");
            assert!(allowed.contains("content-type"), "{origin}: {allowed}");
        }
    }
}
