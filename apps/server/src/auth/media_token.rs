//! The **media token**: a short-lived credential for `<audio>` and `<img>`,
//! which cannot send a header. It rides in the `token` query parameter of the
//! stream, download and cover URLs.
//!
//! The token carries the account id, its expiry and an HMAC over the session
//! id and the expiry. The session id itself never appears in it, so it never
//! sits in a URL or a log line. Verifying finds which of the account's live
//! sessions the MAC was made for, so ending a session ends every token minted
//! for it.
//!
//! Pure: the secret and the clock are inputs.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::{DateTime, Duration, Utc};
use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;
use uuid::Uuid;

type HmacSha256 = Hmac<Sha256>;

/// How long a media token works after it is minted.
pub const MEDIA_TOKEN_TTL: Duration = Duration::hours(6);

/// The TTL to mint with. A dev build takes `raw`, a number of seconds, to
/// shorten it, so an expiry mid-track can be forced by hand; it never
/// lengthens it. A release build ignores `raw`, so production always mints
/// with [`MEDIA_TOKEN_TTL`].
pub fn ttl_from(raw: Option<&str>) -> Duration {
    #[cfg(debug_assertions)]
    if let Some(seconds) = raw
        .and_then(|v| v.trim().parse::<i64>().ok())
        .filter(|s| *s > 0)
    {
        return Duration::seconds(seconds).min(MEDIA_TOKEN_TTL);
    }
    #[cfg(not(debug_assertions))]
    let _ = raw;
    MEDIA_TOKEN_TTL
}

/// A freshly minted media token.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MintedMediaToken {
    pub token: String,
    pub expires_at: DateTime<Utc>,
}

/// Mints a media token for `session_id`, which belongs to `user_id`, that
/// lasts `ttl`.
pub fn mint(
    secret: &[u8],
    user_id: Uuid,
    session_id: &str,
    now: DateTime<Utc>,
    ttl: Duration,
) -> MintedMediaToken {
    let exp = now.timestamp() + ttl.num_seconds();
    let mac = URL_SAFE_NO_PAD.encode(
        mac_for(secret, user_id, exp, session_id)
            .finalize()
            .into_bytes(),
    );
    MintedMediaToken {
        token: format!("{}.{exp}.{mac}", user_id.simple()),
        expires_at: DateTime::from_timestamp(exp, 0)
            .expect("a timestamp at most six hours ahead is valid"),
    }
}

/// A media token that parsed and has not expired, but whose MAC is not yet
/// checked against a session.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnverifiedMediaToken {
    user_id: Uuid,
    exp: i64,
    mac: Vec<u8>,
}

/// Reads a media token. Answers `None` when it is malformed or past its
/// expiry; the MAC is checked by [`UnverifiedMediaToken::session_among`].
pub fn read(token: &str, now: DateTime<Utc>) -> Option<UnverifiedMediaToken> {
    let mut fields = token.split('.');
    let (user_id, exp, mac) = (fields.next()?, fields.next()?, fields.next()?);
    if fields.next().is_some() {
        return None;
    }
    let user_id = Uuid::try_parse(user_id).ok()?;
    let exp: i64 = exp.parse().ok()?;
    let mac = URL_SAFE_NO_PAD.decode(mac).ok()?;
    if exp <= now.timestamp() {
        return None;
    }
    Some(UnverifiedMediaToken { user_id, exp, mac })
}

impl UnverifiedMediaToken {
    /// The account whose sessions the token may have been minted for.
    pub fn user_id(&self) -> Uuid {
        self.user_id
    }

    /// The one session among `session_ids` (the account's live sessions) that
    /// this token was minted for, if any.
    pub fn session_among<'a>(
        &self,
        secret: &[u8],
        session_ids: impl IntoIterator<Item = &'a str>,
    ) -> Option<&'a str> {
        session_ids.into_iter().find(|session_id| {
            mac_for(secret, self.user_id, self.exp, session_id)
                .verify_slice(&self.mac)
                .is_ok()
        })
    }
}

/// The MAC binds the session and the expiry, and the account too, so a token
/// whose account is swapped never matches another account's session.
fn mac_for(secret: &[u8], user_id: Uuid, exp: i64, session_id: &str) -> HmacSha256 {
    let mut mac = HmacSha256::new_from_slice(secret).expect("HMAC takes a key of any length");
    mac.update(user_id.as_bytes());
    mac.update(&exp.to_be_bytes());
    mac.update(session_id.as_bytes());
    mac
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    const SECRET: &[u8] = b"a-64-byte-secret-would-be-here-but-any-length-key-works-for-hmac";
    const SESSION: &str = "sessionAAAAAAAAAAAAAAAAAAAAAAAAA";
    const OTHER_SESSION: &str = "sessionBBBBBBBBBBBBBBBBBBBBBBBBB";

    fn now() -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 12, 9, 12, 0, 0).unwrap()
    }

    fn user() -> Uuid {
        Uuid::parse_str("0b6f6c1e-8a43-4d2b-9f57-3a8e1f0c2d44").unwrap()
    }

    /// The session a token resolves to among the account's sessions, read at `at`.
    fn verify<'a>(token: &str, at: DateTime<Utc>, sessions: &[&'a str]) -> Option<&'a str> {
        let token = read(token, at)?;
        if token.user_id() != user() {
            return None;
        }
        token.session_among(SECRET, sessions.iter().copied())
    }

    fn replace_field(token: &str, index: usize, value: &str) -> String {
        let mut fields: Vec<&str> = token.split('.').collect();
        fields[index] = value;
        fields.join(".")
    }

    #[test]
    fn a_minted_token_verifies_for_its_session() {
        let minted = mint(SECRET, user(), SESSION, now(), MEDIA_TOKEN_TTL);

        assert_eq!(
            verify(&minted.token, now(), &[OTHER_SESSION, SESSION]),
            Some(SESSION)
        );
    }

    #[test]
    fn the_token_lasts_six_hours() {
        let minted = mint(SECRET, user(), SESSION, now(), MEDIA_TOKEN_TTL);

        assert_eq!(
            minted.expires_at,
            Utc.with_ymd_and_hms(2026, 12, 9, 18, 0, 0).unwrap()
        );
        let just_before = now() + Duration::hours(6) - Duration::seconds(1);
        assert_eq!(
            verify(&minted.token, just_before, &[SESSION]),
            Some(SESSION)
        );
    }

    #[test]
    fn the_token_fails_once_it_expires() {
        let minted = mint(SECRET, user(), SESSION, now(), MEDIA_TOKEN_TTL);

        assert_eq!(
            verify(&minted.token, now() + Duration::hours(6), &[SESSION]),
            None
        );
        assert_eq!(
            verify(&minted.token, now() + Duration::days(1), &[SESSION]),
            None
        );
    }

    #[test]
    fn the_token_never_contains_the_session_id() {
        let minted = mint(SECRET, user(), SESSION, now(), MEDIA_TOKEN_TTL);

        assert!(!minted.token.contains(SESSION), "{}", minted.token);
    }

    #[test]
    fn a_tampered_expiry_fails() {
        let minted = mint(SECRET, user(), SESSION, now(), MEDIA_TOKEN_TTL);
        let later = (now() + Duration::hours(48)).timestamp().to_string();

        assert_eq!(
            verify(&replace_field(&minted.token, 1, &later), now(), &[SESSION]),
            None
        );
    }

    #[test]
    fn a_tampered_account_fails() {
        let minted = mint(SECRET, user(), SESSION, now(), MEDIA_TOKEN_TTL);
        let other = Uuid::parse_str("7c1d2e3f-4a5b-4c6d-8e7f-901a2b3c4d5e").unwrap();
        let tampered = replace_field(&minted.token, 0, &other.simple().to_string());

        let read_back = read(&tampered, now()).unwrap();
        assert_eq!(read_back.user_id(), other);
        assert_eq!(read_back.session_among(SECRET, [SESSION]), None);
    }

    #[test]
    fn a_tampered_mac_fails() {
        let minted = mint(SECRET, user(), SESSION, now(), MEDIA_TOKEN_TTL);
        let mac = minted.token.rsplit('.').next().unwrap();
        let flipped: String = mac
            .chars()
            .enumerate()
            .map(|(i, c)| {
                if i == 0 {
                    if c == 'A' {
                        'B'
                    } else {
                        'A'
                    }
                } else {
                    c
                }
            })
            .collect();

        assert_eq!(
            verify(
                &replace_field(&minted.token, 2, &flipped),
                now(),
                &[SESSION]
            ),
            None
        );
    }

    #[test]
    fn a_token_minted_under_another_secret_fails() {
        let minted = mint(
            b"some-other-secret",
            user(),
            SESSION,
            now(),
            MEDIA_TOKEN_TTL,
        );

        assert_eq!(verify(&minted.token, now(), &[SESSION]), None);
    }

    #[test]
    fn a_token_fails_against_a_different_session_of_the_same_account() {
        let minted = mint(SECRET, user(), SESSION, now(), MEDIA_TOKEN_TTL);

        assert_eq!(verify(&minted.token, now(), &[OTHER_SESSION]), None);
    }

    #[cfg(debug_assertions)]
    #[test]
    fn a_dev_build_can_shorten_the_ttl() {
        assert_eq!(ttl_from(Some("30")), Duration::seconds(30));
        assert_eq!(ttl_from(Some(" 90 ")), Duration::seconds(90));
    }

    #[cfg(debug_assertions)]
    #[test]
    fn a_dev_build_never_lengthens_the_ttl() {
        assert_eq!(ttl_from(Some("86400")), MEDIA_TOKEN_TTL);
    }

    #[test]
    fn an_unset_or_unusable_override_keeps_six_hours() {
        for raw in [None, Some(""), Some("soon"), Some("0"), Some("-5")] {
            assert_eq!(ttl_from(raw), MEDIA_TOKEN_TTL, "for {raw:?}");
        }
    }

    #[cfg(not(debug_assertions))]
    #[test]
    fn a_release_build_ignores_the_override() {
        assert_eq!(ttl_from(Some("30")), MEDIA_TOKEN_TTL);
    }

    #[test]
    fn a_token_minted_with_a_shorter_ttl_expires_then() {
        let minted = mint(SECRET, user(), SESSION, now(), Duration::seconds(30));

        assert_eq!(minted.expires_at, now() + Duration::seconds(30));
        assert_eq!(
            verify(&minted.token, now() + Duration::seconds(30), &[SESSION]),
            None
        );
    }

    #[test]
    fn a_malformed_token_is_not_read() {
        for token in [
            "",
            "abc",
            "a.b.c",
            "a.b.c.d",
            &format!("{}.notanumber.AAAA", user().simple()),
        ] {
            assert_eq!(read(token, now()), None, "for {token:?}");
        }
    }
}
