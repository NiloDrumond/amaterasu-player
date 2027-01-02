//! The Card Listing: the Server's answer for a Card Selection.
//!
//! Field names follow the API contract (camelCase on the wire).

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::card::SelectionEntry;

/// Every resolved track with its card path, content version and estimated
/// size, plus every selected playlist as an ordered list of track ids.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardListing {
    pub instance_id: String,
    pub profile: String,
    pub tracks: Vec<ListedTrack>,
    pub playlists: Vec<ListedPlaylist>,
    #[serde(default)]
    pub missing_entries: Vec<SelectionEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListedTrack {
    pub track_id: Uuid,
    /// Card-relative path with `/` separators, e.g. `Music/A/B (2001)/01-01 - T.mp3`.
    pub path: String,
    /// Content version: changes exactly when the downloaded bytes would.
    pub version: String,
    pub duration_ms: u64,
    pub estimated_bytes: u64,
    /// Track artist, for playlist `#EXTINF` lines.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub artist: Option<String>,
    /// Track title, for playlist `#EXTINF` lines.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// Indices into the request's selection of the entries that resolved
    /// this track, ascending.
    #[serde(default)]
    pub entries: Vec<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListedPlaylist {
    pub playlist_id: Uuid,
    pub name: String,
    /// Cleaned, unique file name stem, without extension; the Player model's
    /// playlist style adds location and extension.
    pub file_name: String,
    pub track_ids: Vec<Uuid>,
}
