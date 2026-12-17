use amaterasu_macros::api_type;
use serde::Serialize;

use crate::transcoding::TranscodeProfile;

#[api_type("response/transcode")]
#[derive(Debug, Serialize, Clone)]
pub struct TranscodeProfileResponse {
    pub id: TranscodeProfile,
    pub label: String,
    pub extension: Option<String>,
    pub mime: Option<String>,
    pub bitrate_kbps: Option<u32>,
    pub is_default: bool,
}

impl TranscodeProfileResponse {
    pub fn all() -> Vec<Self> {
        TranscodeProfile::ALL
            .into_iter()
            .map(|p| Self {
                id: p,
                label: p.label().to_string(),
                extension: p.extension().map(str::to_string),
                mime: p.mime().map(str::to_string),
                bitrate_kbps: p.bitrate_kbps(),
                is_default: p == TranscodeProfile::default(),
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_profile_is_listed_exactly_once() {
        let all = TranscodeProfileResponse::all();
        assert_eq!(all.len(), TranscodeProfile::ALL.len());

        let mut ids: Vec<_> = all.iter().map(|p| p.id).collect();
        ids.dedup();
        assert_eq!(ids.len(), TranscodeProfile::ALL.len());
    }

    #[test]
    fn exactly_one_profile_is_marked_default() {
        let all = TranscodeProfileResponse::all();
        let defaults: Vec<_> = all.iter().filter(|p| p.is_default).collect();
        assert_eq!(defaults.len(), 1);
        assert_eq!(defaults[0].id, TranscodeProfile::Original);
    }

    #[test]
    fn encoded_profiles_expose_container_details_and_passthrough_does_not() {
        let all = TranscodeProfileResponse::all();
        let original = all
            .iter()
            .find(|p| p.id == TranscodeProfile::Original)
            .unwrap();
        assert_eq!(original.extension, None);
        assert_eq!(original.bitrate_kbps, None);

        let mp3 = all
            .iter()
            .find(|p| p.id == TranscodeProfile::Mp3_320)
            .unwrap();
        assert_eq!(mp3.extension.as_deref(), Some("mp3"));
        assert_eq!(mp3.mime.as_deref(), Some("audio/mpeg"));
        assert_eq!(mp3.bitrate_kbps, Some(320));
    }

    #[test]
    fn serializes_with_camel_case_field_names() {
        let all = TranscodeProfileResponse::all();
        let json = serde_json::to_string(&all).unwrap();
        assert!(json.contains("bitrateKbps"));
        assert!(json.contains("isDefault"));
        assert!(!json.contains("bitrate_kbps"));
    }
}
