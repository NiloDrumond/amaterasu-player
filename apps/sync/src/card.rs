//! What the tool keeps on the Card under `.amaterasu/`: the Card binding, the
//! Card Selection and the Card Manifest. All JSON, with a schema version.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Current schema version of the files in `.amaterasu/`.
pub const SCHEMA_VERSION: u32 = 1;

/// Folder on the Card that holds the tool's own files.
pub const STATE_DIR: &str = ".amaterasu";
/// Card binding file, relative to the Card root.
pub const BINDING_FILE: &str = ".amaterasu/card.json";
/// Card Selection file, relative to the Card root.
pub const SELECTION_FILE: &str = ".amaterasu/selection.json";
/// Card Manifest file, relative to the Card root.
pub const MANIFEST_FILE: &str = ".amaterasu/manifest.json";
/// Folder for `.part` files, relative to the Card root.
pub const TMP_DIR: &str = ".amaterasu/tmp";

/// Which Server and Account a Card belongs to, and the rules it follows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardBinding {
    pub schema_version: u32,
    /// The Server's `instanceId`.
    pub instance_id: String,
    pub account_id: Uuid,
    /// Player model name, e.g. `echo-nano`.
    pub model: String,
    /// Download profile, e.g. `mp3-320` or `original`.
    pub profile: String,
}

/// The sources whose tracks belong on the Card.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardSelection {
    pub schema_version: u32,
    pub entries: Vec<SelectionEntry>,
}

/// One Card Selection entry, as the API names it: `{ kind, id? }`.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectionEntry {
    pub kind: SelectionKind,
    /// Absent for `favorites`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<Uuid>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SelectionKind {
    Collection,
    Playlist,
    Favorites,
    Album,
    Artist,
}

/// The tool's record of every file it wrote. Files absent from it are not the
/// tool's and are never touched.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardManifest {
    pub schema_version: u32,
    pub tracks: Vec<ManifestTrack>,
    #[serde(default)]
    pub playlists: Vec<ManifestPlaylist>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestTrack {
    pub track_id: Uuid,
    /// Card-relative path, `/` separators.
    pub path: String,
    pub version: String,
    /// Size in bytes of the file as written.
    pub size: u64,
    /// Write time, milliseconds since the Unix epoch.
    pub written_at_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestPlaylist {
    pub playlist_id: Uuid,
    /// Card-relative path of the playlist file.
    pub path: String,
    /// Tracks the file lists, in order, as written (failed tracks omitted).
    pub track_ids: Vec<Uuid>,
    pub size: u64,
    pub written_at_ms: u64,
}

impl CardManifest {
    pub fn new() -> Self {
        CardManifest {
            schema_version: SCHEMA_VERSION,
            ..Default::default()
        }
    }
}

impl CardSelection {
    pub fn new() -> Self {
        CardSelection {
            schema_version: SCHEMA_VERSION,
            ..Default::default()
        }
    }
}
