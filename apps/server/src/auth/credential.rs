use axum::http::{header, request::Parts};
use axum_extra::extract::CookieJar;

use crate::auth::SESSION_COOKIE_NAME;

/// A credential a request carries that names a session. Every form ends in the
/// same session validation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SessionCredential {
    /// The browser's HttpOnly session cookie.
    Cookie(String),
    /// `Authorization: Bearer <session id>`, sent by the app, which talks to
    /// the Server cross-site where the cookie is never sent.
    Bearer(String),
    /// A media token in the `token` query parameter, which `<audio>` and
    /// `<img>` can carry where they cannot send a header. Only the media
    /// routes accept it.
    MediaToken(String),
}

/// Picks the one credential a request is authenticated by: the session cookie,
/// then a bearer session, then, on the media routes only, a media token. The
/// first form present decides, so a later one is not tried when an earlier one
/// is present but turns out invalid.
pub fn select_credential(parts: &Parts) -> Option<SessionCredential> {
    if let Some(cookie) = CookieJar::from_headers(&parts.headers).get(SESSION_COOKIE_NAME) {
        return Some(SessionCredential::Cookie(cookie.value().to_owned()));
    }
    if let Some(session_id) = bearer_session(parts) {
        return Some(SessionCredential::Bearer(session_id));
    }
    if is_media_path(parts.uri.path()) {
        return media_token(parts).map(SessionCredential::MediaToken);
    }
    None
}

/// The stream, download and cover routes: the ones an `<audio>` or `<img>`
/// fetches by itself. Matched with or without the `/api` prefix, which a
/// nested router strips before its middleware runs.
fn is_media_path(path: &str) -> bool {
    let path = match path.strip_prefix("/api") {
        Some(rest) if rest.starts_with('/') => rest,
        _ => path,
    };
    let Some(path) = path.strip_prefix('/') else {
        return false;
    };
    let segments: Vec<&str> = path.split('/').collect();
    matches!(
        segments.as_slice(),
        ["tracks", id, "stream" | "download"] if !id.is_empty()
    ) || matches!(segments.as_slice(), ["covers", file] if !file.is_empty())
}

/// The first `token` query parameter, if it is not empty.
fn media_token(parts: &Parts) -> Option<String> {
    let query = parts.uri.query()?;
    url::form_urlencoded::parse(query.as_bytes())
        .find(|(name, _)| name == "token")
        .map(|(_, value)| value.into_owned())
        .filter(|value| !value.is_empty())
}

/// The session id from `Authorization: Bearer <id>`. Anything else in that
/// header, another scheme or a malformed value, counts as no header at all.
fn bearer_session(parts: &Parts) -> Option<String> {
    let value = parts.headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let (scheme, token) = value.split_once(' ')?;
    if !scheme.eq_ignore_ascii_case("bearer") || token.is_empty() || token.contains(' ') {
        return None;
    }
    Some(token.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::Request;

    fn parts(headers: &[(&str, &str)]) -> Parts {
        parts_at("/api/auth/me", headers)
    }

    fn parts_at(uri: &str, headers: &[(&str, &str)]) -> Parts {
        let mut builder = Request::builder().uri(uri);
        for (name, value) in headers {
            builder = builder.header(*name, *value);
        }
        builder.body(()).unwrap().into_parts().0
    }

    #[test]
    fn no_credential_when_the_request_carries_none() {
        assert_eq!(select_credential(&parts(&[])), None);
    }

    #[test]
    fn reads_the_session_cookie() {
        let parts = parts(&[("cookie", "theme=dark; SESSION=abc123")]);
        assert_eq!(
            select_credential(&parts),
            Some(SessionCredential::Cookie("abc123".into()))
        );
    }

    #[test]
    fn reads_a_bearer_session_when_there_is_no_cookie() {
        let parts = parts(&[("authorization", "Bearer abc123")]);
        assert_eq!(
            select_credential(&parts),
            Some(SessionCredential::Bearer("abc123".into()))
        );
    }

    #[test]
    fn the_cookie_decides_even_when_a_bearer_session_is_also_sent() {
        // A present but invalid cookie is what gets validated, and fails: the
        // bearer header is never tried as a fallback.
        let parts = parts(&[
            ("cookie", "SESSION=stale"),
            ("authorization", "Bearer valid"),
        ]);
        assert_eq!(
            select_credential(&parts),
            Some(SessionCredential::Cookie("stale".into()))
        );
    }

    #[test]
    fn a_cookie_with_another_name_is_not_a_session() {
        let parts = parts(&[("cookie", "theme=dark"), ("authorization", "Bearer abc123")]);
        assert_eq!(
            select_credential(&parts),
            Some(SessionCredential::Bearer("abc123".into()))
        );
    }

    #[test]
    fn the_bearer_scheme_is_case_insensitive() {
        let parts = parts(&[("authorization", "bearer abc123")]);
        assert_eq!(
            select_credential(&parts),
            Some(SessionCredential::Bearer("abc123".into()))
        );
    }

    #[test]
    fn a_malformed_authorization_header_counts_as_absent() {
        for value in [
            "Basic dXNlcjpwYXNz",
            "Bearer",
            "Bearer ",
            "Bearer a b",
            "abc123",
        ] {
            let parts = parts(&[("authorization", value)]);
            assert_eq!(select_credential(&parts), None, "for {value:?}");
        }
    }

    #[test]
    fn a_non_utf8_authorization_header_counts_as_absent() {
        let mut parts = parts(&[]);
        parts.headers.insert(
            header::AUTHORIZATION,
            header::HeaderValue::from_bytes(b"Bearer \xff\xfe").unwrap(),
        );
        assert_eq!(select_credential(&parts), None);
    }

    const MEDIA_PATHS: [&str; 3] = [
        "/api/tracks/0b6f6c1e-8a43-4d2b-9f57-3a8e1f0c2d44/stream",
        "/api/tracks/0b6f6c1e-8a43-4d2b-9f57-3a8e1f0c2d44/download",
        "/api/covers/abc.jpg",
    ];

    #[test]
    fn reads_a_media_token_on_the_media_routes() {
        for path in MEDIA_PATHS {
            let parts = parts_at(&format!("{path}?token=t0k3n"), &[]);
            assert_eq!(
                select_credential(&parts),
                Some(SessionCredential::MediaToken("t0k3n".into())),
                "for {path}"
            );
        }
    }

    #[test]
    fn reads_the_media_token_beside_other_query_parameters() {
        let parts = parts_at(
            &format!("{}?profile=original&token=t0k3n", MEDIA_PATHS[0]),
            &[],
        );
        assert_eq!(
            select_credential(&parts),
            Some(SessionCredential::MediaToken("t0k3n".into()))
        );
    }

    #[test]
    fn a_media_token_is_ignored_on_any_other_route() {
        for path in [
            "/api/auth/me",
            "/api/tracks/0b6f6c1e-8a43-4d2b-9f57-3a8e1f0c2d44",
            "/api/tracks/0b6f6c1e-8a43-4d2b-9f57-3a8e1f0c2d44/scrobble",
            "/api/albums",
            "/api/auth/media-token",
            "/api/covers",
            "/api/covers/a/b",
            "/api/tracks/x/stream/extra",
        ] {
            let parts = parts_at(&format!("{path}?token=t0k3n"), &[]);
            assert_eq!(select_credential(&parts), None, "for {path}");
        }
    }

    #[test]
    fn the_api_prefix_must_end_at_a_slash() {
        for path in [
            "/apitracks/0b6f6c1e-8a43-4d2b-9f57-3a8e1f0c2d44/stream",
            "/apicovers/abc.jpg",
            "/api//tracks/0b6f6c1e-8a43-4d2b-9f57-3a8e1f0c2d44/stream",
            "tracks/0b6f6c1e-8a43-4d2b-9f57-3a8e1f0c2d44/stream",
        ] {
            assert!(!is_media_path(path), "for {path}");
        }
        assert!(is_media_path("/tracks/x/stream"));
        assert!(is_media_path("/covers/abc.jpg"));
    }

    #[test]
    fn the_cookie_and_the_bearer_session_come_before_a_media_token() {
        let uri = format!("{}?token=t0k3n", MEDIA_PATHS[0]);

        let with_cookie = parts_at(
            &uri,
            &[("cookie", "SESSION=abc"), ("authorization", "Bearer def")],
        );
        assert_eq!(
            select_credential(&with_cookie),
            Some(SessionCredential::Cookie("abc".into()))
        );

        let with_bearer = parts_at(&uri, &[("authorization", "Bearer def")]);
        assert_eq!(
            select_credential(&with_bearer),
            Some(SessionCredential::Bearer("def".into()))
        );
    }

    #[test]
    fn an_empty_media_token_counts_as_absent() {
        let parts = parts_at(&format!("{}?token=", MEDIA_PATHS[2]), &[]);
        assert_eq!(select_credential(&parts), None);
    }
}
