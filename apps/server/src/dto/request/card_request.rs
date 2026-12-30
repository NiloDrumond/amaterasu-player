use amaterasu_macros::api_type;
use garde::Validate;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::card::PlayerModel;
use crate::error::AppError;
use crate::transcoding::TranscodeProfile;

/// The Card Selection and the Card's settings, asking for its Card Listing.
#[api_type("request/card")]
#[derive(Debug, Deserialize, Validate)]
pub struct CardListingParams {
    /// Download profile slug: `mp3-320` or `original`.
    #[garde(skip)]
    pub profile: String,
    /// Player model slug. Absent means `echo-nano`, the only model in v1.
    #[serde(default)]
    #[garde(skip)]
    pub model: Option<String>,
    #[garde(length(max = 1000))]
    pub selection: Vec<SelectionEntry>,
}

impl CardListingParams {
    /// The profile and Player model asked for. A Card holds `MP3 320` or
    /// `Original` only: the Nano lists OGG but not Opus.
    pub fn resolve(&self) -> Result<(TranscodeProfile, PlayerModel), AppError> {
        let profile = match self.profile.parse::<TranscodeProfile>() {
            Ok(p @ (TranscodeProfile::Mp3_320 | TranscodeProfile::Original)) => p,
            _ => {
                return Err(AppError::BadRequest(format!(
                    "unsupported Card profile: {}",
                    self.profile
                )))
            }
        };
        let slug = self.model.as_deref().unwrap_or("echo-nano");
        let model = PlayerModel::from_slug(slug)
            .ok_or_else(|| AppError::BadRequest(format!("unknown Player model: {slug}")))?;
        Ok((profile, model))
    }
}

/// One Card Selection entry. `id` is absent for `favorites`.
#[api_type("request/card")]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct SelectionEntry {
    pub kind: SelectionKind,
    #[serde(default)]
    pub id: Option<Uuid>,
}

#[api_type("request/card")]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum SelectionKind {
    Collection,
    Playlist,
    Favorites,
    Album,
    Artist,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn params(profile: &str, model: Option<&str>) -> CardListingParams {
        CardListingParams {
            profile: profile.into(),
            model: model.map(str::to_string),
            selection: vec![],
        }
    }

    #[test]
    fn mp3_320_and_original_are_accepted_and_the_model_defaults_to_echo_nano() {
        assert_eq!(
            params("mp3-320", None).resolve().unwrap(),
            (TranscodeProfile::Mp3_320, PlayerModel::EchoNano)
        );
        assert_eq!(
            params("original", Some("echo-nano")).resolve().unwrap(),
            (TranscodeProfile::Original, PlayerModel::EchoNano)
        );
    }

    #[test]
    fn opus_and_unknown_profiles_or_models_are_bad_requests() {
        for p in [
            params("opus-128", None),
            params("flac", None),
            params("mp3-320", Some("ipod")),
        ] {
            assert!(matches!(p.resolve(), Err(AppError::BadRequest(_))));
        }
    }
}
