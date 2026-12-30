//! Player models: the named set of rules a Card follows.

use serde::{Deserialize, Serialize};

/// A Player model. New players are new values of this, not new code paths.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerModel {
    pub name: String,
    /// Most tracks the player indexes.
    pub track_limit: u32,
    /// Whether playlist files count toward `track_limit` (unknown for the
    /// Echo Nano until the device probe; off by default).
    pub playlists_count_toward_limit: bool,
    /// Free space the planner always leaves untouched.
    pub safety_margin_bytes: u64,
    pub playlist_style: PlaylistStyle,
}

/// How the player wants M3U files: all configuration, because the firmware's
/// format is undocumented and has to be confirmed on the device.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistStyle {
    /// Card-relative folder for playlist files; empty means the Card root.
    pub location: String,
    /// File extension without the dot: `m3u` or `m3u8`.
    pub extension: String,
    /// Separator between path components inside entries: `/` or `\`.
    pub separator: String,
    pub relative_base: RelativeBase,
    /// Start the file with a UTF-8 byte order mark.
    pub bom: bool,
    /// Most entries the player reads from one playlist, if known.
    pub entry_limit: Option<u32>,
}

/// What playlist entries are relative to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RelativeBase {
    /// `Music/Artist/Album/01-01 - Title.mp3`
    CardRoot,
    /// Relative to the playlist file's folder (`../Music/…` when nested).
    PlaylistFolder,
}

impl PlayerModel {
    pub const ECHO_NANO: &'static str = "echo-nano";

    /// The Snowsky Echo Nano.
    pub fn echo_nano() -> Self {
        PlayerModel {
            name: Self::ECHO_NANO.to_owned(),
            track_limit: 8_192,
            playlists_count_toward_limit: false,
            safety_margin_bytes: 64 * 1024 * 1024,
            playlist_style: PlaylistStyle {
                location: String::new(),
                extension: "m3u".to_owned(),
                separator: "/".to_owned(),
                relative_base: RelativeBase::CardRoot,
                bom: false,
                entry_limit: None,
            },
        }
    }

    /// Look a model up by name.
    pub fn by_name(name: &str) -> Option<Self> {
        match name {
            Self::ECHO_NANO => Some(Self::echo_nano()),
            _ => None,
        }
    }
}

impl PlaylistStyle {
    /// Card-relative path of a playlist file for a listing `file_name` stem.
    pub fn file_path(&self, file_name: &str) -> String {
        let location = self.location.trim_matches('/');
        if location.is_empty() {
            format!("{file_name}.{}", self.extension)
        } else {
            format!("{location}/{file_name}.{}", self.extension)
        }
    }
}
