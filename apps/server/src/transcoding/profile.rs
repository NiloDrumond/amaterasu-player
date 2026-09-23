use std::str::FromStr;

use amaterasu_macros::api_type;
use serde::{Deserialize, Serialize};

/// Delivery formats the server can produce for a track.
///
/// `Original` is passthrough: the source file is served untouched, which is
/// what `/stream` has always done and remains its default.
#[allow(non_camel_case_types)] // Mp3_320 / Opus_128 mirror the mp3-320 / opus-128 slugs
#[api_type("response/transcode")]
#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Hash, Default)]
pub enum TranscodeProfile {
    #[default]
    #[serde(rename = "original")]
    Original,
    #[serde(rename = "mp3-320")]
    Mp3_320,
    #[serde(rename = "opus-128")]
    Opus_128,
}

impl TranscodeProfile {
    pub const ALL: [TranscodeProfile; 3] = [Self::Original, Self::Mp3_320, Self::Opus_128];

    /// Stable identifier used in query params, cache filenames and the wire
    /// format. Changing one of these invalidates cache entries by design.
    pub fn slug(self) -> &'static str {
        match self {
            Self::Original => "original",
            Self::Mp3_320 => "mp3-320",
            Self::Opus_128 => "opus-128",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Original => "Original",
            Self::Mp3_320 => "MP3 320 kbps",
            Self::Opus_128 => "Opus 128 kbps",
        }
    }

    pub fn is_passthrough(self) -> bool {
        matches!(self, Self::Original)
    }

    /// `None` for passthrough, whose container is whatever the source is.
    pub fn extension(self) -> Option<&'static str> {
        match self {
            Self::Original => None,
            Self::Mp3_320 => Some("mp3"),
            Self::Opus_128 => Some("opus"),
        }
    }

    pub fn mime(self) -> Option<&'static str> {
        match self {
            Self::Original => None,
            Self::Mp3_320 => Some("audio/mpeg"),
            Self::Opus_128 => Some("audio/ogg"),
        }
    }

    pub fn bitrate_kbps(self) -> Option<u32> {
        match self {
            Self::Original => None,
            Self::Mp3_320 => Some(320),
            Self::Opus_128 => Some(128),
        }
    }

    /// Output-side ffmpeg arguments. The input path, metadata arguments and
    /// output path are supplied by the encoder.
    ///
    /// MP3 carries embedded cover art through as an attached picture; Ogg/Opus
    /// cover art is poorly supported by ffmpeg's muxer, so art is dropped there
    /// and clients rely on separately cached cover images instead.
    pub fn ffmpeg_args(self) -> &'static [&'static str] {
        match self {
            Self::Original => &[],
            Self::Mp3_320 => &[
                "-map",
                "0:a:0",
                "-map",
                "0:v:0?",
                "-c:a",
                "libmp3lame",
                "-b:a",
                "320k",
                "-c:v",
                "copy",
                "-disposition:v:0",
                "attached_pic",
                "-id3v2_version",
                "3",
                "-f",
                "mp3",
            ],
            Self::Opus_128 => &[
                "-map",
                "0:a:0",
                "-vn",
                "-c:a",
                "libopus",
                "-b:a",
                "128k",
                "-vbr",
                "on",
                "-application",
                "audio",
                "-f",
                "opus",
            ],
        }
    }
}

impl FromStr for TranscodeProfile {
    type Err = ();

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Self::ALL.into_iter().find(|p| p.slug() == s).ok_or(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::str::FromStr;

    #[test]
    fn slugs_round_trip_through_from_str() {
        for p in TranscodeProfile::ALL {
            assert_eq!(TranscodeProfile::from_str(p.slug()), Ok(p));
        }
    }

    #[test]
    fn unknown_slug_is_rejected() {
        assert!(TranscodeProfile::from_str("flac-lossless").is_err());
        assert!(TranscodeProfile::from_str("").is_err());
    }

    #[test]
    fn default_profile_is_original() {
        assert_eq!(TranscodeProfile::default(), TranscodeProfile::Original);
    }

    #[test]
    fn only_original_is_passthrough() {
        assert!(TranscodeProfile::Original.is_passthrough());
        assert!(!TranscodeProfile::Mp3_320.is_passthrough());
        assert!(!TranscodeProfile::Opus_128.is_passthrough());
    }

    #[test]
    fn passthrough_has_no_container_of_its_own() {
        assert_eq!(TranscodeProfile::Original.extension(), None);
        assert_eq!(TranscodeProfile::Original.mime(), None);
        assert_eq!(TranscodeProfile::Original.bitrate_kbps(), None);
        assert!(TranscodeProfile::Original.ffmpeg_args().is_empty());
    }

    #[test]
    fn encoded_profiles_declare_container_and_bitrate() {
        assert_eq!(TranscodeProfile::Mp3_320.extension(), Some("mp3"));
        assert_eq!(TranscodeProfile::Mp3_320.mime(), Some("audio/mpeg"));
        assert_eq!(TranscodeProfile::Mp3_320.bitrate_kbps(), Some(320));

        assert_eq!(TranscodeProfile::Opus_128.extension(), Some("opus"));
        assert_eq!(TranscodeProfile::Opus_128.mime(), Some("audio/ogg"));
        assert_eq!(TranscodeProfile::Opus_128.bitrate_kbps(), Some(128));
    }

    #[test]
    fn encoded_profiles_pin_their_codec_and_container_in_args() {
        let mp3 = TranscodeProfile::Mp3_320.ffmpeg_args();
        assert!(mp3.contains(&"libmp3lame"));
        assert!(mp3.contains(&"320k"));
        // -f pins the container so ffmpeg never infers it from the temp path.
        assert!(mp3.contains(&"-f") && mp3.contains(&"mp3"));

        let opus = TranscodeProfile::Opus_128.ffmpeg_args();
        assert!(opus.contains(&"libopus"));
        assert!(opus.contains(&"128k"));
        assert!(opus.contains(&"-f") && opus.contains(&"opus"));
    }

    #[test]
    fn serde_wire_values_are_the_slugs() {
        let json = serde_json::to_string(&TranscodeProfile::Mp3_320).unwrap();
        assert_eq!(json, "\"mp3-320\"");
        let back: TranscodeProfile = serde_json::from_str("\"opus-128\"").unwrap();
        assert_eq!(back, TranscodeProfile::Opus_128);
    }
}
