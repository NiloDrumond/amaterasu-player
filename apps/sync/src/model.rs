//! Player models: the named set of rules a Card follows.

use serde::{Deserialize, Serialize};

/// The name of a Player model, as the Card binding, the Card Listing request
/// and the command line spell it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, clap::ValueEnum)]
pub enum ModelName {
    /// Snowsky Echo Nano.
    #[serde(rename = "echo-nano")]
    #[value(name = "echo-nano")]
    EchoNano,
}

impl ModelName {
    pub fn as_str(self) -> &'static str {
        match self {
            ModelName::EchoNano => PlayerModel::ECHO_NANO,
        }
    }

    /// The model's rules.
    pub fn rules(self) -> PlayerModel {
        match self {
            ModelName::EchoNano => PlayerModel::echo_nano(),
        }
    }
}

impl std::fmt::Display for ModelName {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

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

/// Changes to a model's [`PlaylistStyle`], kept in the Card binding
/// (`.amaterasu/card.json`, key `playlistStyle`) so the format can follow
/// the device without a new release. Every field is optional; absent fields
/// keep the model's value. Example:
///
/// ```json
/// "playlistStyle": { "location": "Playlists", "extension": "m3u8",
///                    "separator": "\\", "relativeBase": "playlistFolder",
///                    "bom": true, "entryLimit": 1000 }
/// ```
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlaylistStyleOverride {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub location: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extension: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub separator: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub relative_base: Option<RelativeBase>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bom: Option<bool>,
    /// `0` means no limit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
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
}

impl PlaylistStyle {
    /// This style with `changes` applied.
    pub fn with(&self, changes: &PlaylistStyleOverride) -> Self {
        let c = changes.clone();
        PlaylistStyle {
            location: c.location.unwrap_or_else(|| self.location.clone()),
            extension: c.extension.unwrap_or_else(|| self.extension.clone()),
            separator: c.separator.unwrap_or_else(|| self.separator.clone()),
            relative_base: c.relative_base.unwrap_or(self.relative_base),
            bom: c.bom.unwrap_or(self.bom),
            entry_limit: match c.entry_limit {
                Some(0) => None,
                Some(n) => Some(n),
                None => self.entry_limit,
            },
        }
    }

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
