use amaterasu_macros::api_type;
use serde::Deserialize;

use crate::{error::AppError, transcoding::TranscodeProfile};

#[api_type("request/transcode")]
#[derive(Debug, Deserialize, Default)]
pub struct ProfileQuery {
    #[serde(default)]
    pub profile: Option<String>,
}

impl ProfileQuery {
    /// An absent parameter means passthrough, preserving the endpoint's
    /// original behaviour. An unrecognised one is a client error rather than a
    /// silent fallback, so typos surface instead of quietly serving FLAC.
    pub fn resolve(&self) -> Result<TranscodeProfile, AppError> {
        match self.profile.as_deref() {
            None | Some("") => Ok(TranscodeProfile::default()),
            Some(raw) => raw
                .parse::<TranscodeProfile>()
                .map_err(|_| AppError::BadRequest(format!("unknown transcode profile: {raw}"))),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn absent_profile_resolves_to_original() {
        let q = ProfileQuery { profile: None };
        assert_eq!(q.resolve().unwrap(), TranscodeProfile::Original);
    }

    #[test]
    fn empty_profile_resolves_to_original() {
        let q = ProfileQuery {
            profile: Some(String::new()),
        };
        assert_eq!(q.resolve().unwrap(), TranscodeProfile::Original);
    }

    #[test]
    fn known_slugs_resolve() {
        let q = ProfileQuery {
            profile: Some("mp3-320".into()),
        };
        assert_eq!(q.resolve().unwrap(), TranscodeProfile::Mp3_320);
    }

    #[test]
    fn unknown_slug_is_a_bad_request_not_a_silent_fallback() {
        let q = ProfileQuery {
            profile: Some("mp3-1411".into()),
        };
        assert!(matches!(q.resolve(), Err(AppError::BadRequest(_))));
    }
}
