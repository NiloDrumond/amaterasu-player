use amaterasu_macros::api_type;
use serde::Serialize;
use uuid::Uuid;

use crate::dto::request::SelectionEntry;
use crate::transcoding::TranscodeProfile;

/// The Server's answer for a Card Selection: every resolved track with its
/// card path, content version and estimated size, plus every selected
/// playlist as an ordered list of track ids.
#[api_type("response/card")]
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct CardListingResponse {
    pub instance_id: Uuid,
    pub profile: TranscodeProfile,
    pub tracks: Vec<ListedTrackResponse>,
    pub playlists: Vec<ListedPlaylistResponse>,
    /// Entries that no longer exist, or belong to another Account.
    pub missing_entries: Vec<SelectionEntry>,
}

#[api_type("response/card")]
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct ListedTrackResponse {
    pub track_id: Uuid,
    /// Card-relative, `/`-separated.
    pub path: String,
    /// The artist and title tags the file carries, for playlist `#EXTINF` lines.
    pub artist: Option<String>,
    pub title: String,
    /// Changes exactly when the downloaded bytes would.
    pub version: String,
    #[ts(type = "number")]
    pub duration_ms: u64,
    #[ts(type = "number")]
    pub estimated_bytes: u64,
    /// Indices into the request's `selection` of the entries that named this
    /// track, ascending.
    pub entries: Vec<u32>,
}

#[api_type("response/card")]
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct ListedPlaylistResponse {
    pub playlist_id: Uuid,
    pub name: String,
    /// Cleaned, unique file name stem without extension: the Player model's
    /// playlist style adds folder and extension.
    pub file_name: String,
    /// In playlist order; only tracks that are in the listing.
    pub track_ids: Vec<Uuid>,
}
