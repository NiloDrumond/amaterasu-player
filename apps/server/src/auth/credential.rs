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
}

/// Picks the one credential a request is authenticated by: the session cookie,
/// then a bearer session. The first form present decides, so a later one is
/// not tried when an earlier one is present but turns out invalid.
pub fn select_credential(parts: &Parts) -> Option<SessionCredential> {
    if let Some(cookie) = CookieJar::from_headers(&parts.headers).get(SESSION_COOKIE_NAME) {
        return Some(SessionCredential::Cookie(cookie.value().to_owned()));
    }
    bearer_session(parts).map(SessionCredential::Bearer)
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
        let mut builder = Request::builder().uri("/api/auth/me");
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
}
