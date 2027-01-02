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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dto::request::SelectionKind;

    /// `amaterasu-sync` tests its HTTP client against this fixture, so it has
    /// to be exactly what the endpoint sends.
    const SYNC_FIXTURE: &str = include_str!("../../../../sync/tests/fixtures/card-listing.json");

    fn id(n: u128) -> Uuid {
        Uuid::from_u128(n)
    }

    #[test]
    fn serialises_as_the_sync_tools_fixture() {
        let response = CardListingResponse {
            instance_id: "7d1f6a52-3c1e-4f0b-9a57-2b8e4c0d9e11".parse().unwrap(),
            profile: TranscodeProfile::Mp3_320,
            tracks: vec![
                ListedTrackResponse {
                    track_id: id(1),
                    path: "Music/Artist/Album (2001)/01-01 - One.mp3".into(),
                    artist: Some("Artist".into()),
                    title: "One".into(),
                    version: "a1b2c3".into(),
                    duration_ms: 200_000,
                    estimated_bytes: 8_000_000,
                    entries: vec![0, 1],
                },
                ListedTrackResponse {
                    track_id: id(2),
                    path: "Music/Unknown Artist/Unknown Album/01-02 - Two.mp3".into(),
                    artist: None,
                    title: "Two".into(),
                    version: "d4e5f6".into(),
                    duration_ms: 100_000,
                    estimated_bytes: 4_000_000,
                    entries: vec![1],
                },
            ],
            playlists: vec![ListedPlaylistResponse {
                playlist_id: id(7),
                name: "Road Trip".into(),
                file_name: "Road Trip".into(),
                track_ids: vec![id(2), id(1)],
            }],
            missing_entries: vec![
                SelectionEntry {
                    kind: SelectionKind::Collection,
                    id: Some(id(9)),
                },
                SelectionEntry {
                    kind: SelectionKind::Favorites,
                    id: None,
                },
            ],
        };

        let expected: serde_json::Value = serde_json::from_str(SYNC_FIXTURE).unwrap();
        assert_eq!(serde_json::to_value(&response).unwrap(), expected);
    }
}
