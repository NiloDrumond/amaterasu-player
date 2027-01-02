//! The Card Listing reads the shape in the spec's API contract sketch.

use amaterasu_sync::card::{CardBinding, Profile, SelectionEntry, SelectionKind};
use amaterasu_sync::listing::CardListing;
use amaterasu_sync::model::ModelName;
use uuid::Uuid;

#[test]
fn card_listing_reads_the_api_contract_shape() {
    let json = r#"{
        "instanceId": "srv",
        "profile": "mp3-320",
        "tracks": [{
            "trackId": "00000000-0000-0000-0000-000000000001",
            "path": "Music/A/X (2001)/01-01 - One.mp3",
            "version": "abc",
            "durationMs": 200000,
            "estimatedBytes": 8000000
        }],
        "playlists": [{
            "playlistId": "00000000-0000-0000-0000-000000000007",
            "name": "Road Trip",
            "fileName": "Road Trip",
            "trackIds": ["00000000-0000-0000-0000-000000000001"]
        }],
        "missingEntries": [{ "kind": "collection", "id": "00000000-0000-0000-0000-000000000009" }]
    }"#;

    let listing: CardListing = serde_json::from_str(json).unwrap();

    assert_eq!(listing.tracks[0].estimated_bytes, 8_000_000);
    assert_eq!(listing.playlists[0].track_ids, vec![Uuid::from_u128(1)]);
    assert_eq!(
        listing.missing_entries,
        vec![SelectionEntry {
            kind: SelectionKind::Collection,
            id: Some(Uuid::from_u128(9)),
        }]
    );
}

#[test]
fn favorites_entry_has_no_id() {
    let entry = SelectionEntry {
        kind: SelectionKind::Favorites,
        id: None,
    };

    assert_eq!(
        serde_json::to_string(&entry).unwrap(),
        r#"{"kind":"favorites"}"#
    );
}

#[test]
fn the_card_binding_keeps_its_json_shape() {
    let json = r#"{"schemaVersion":1,"instanceId":"srv","accountId":"00000000-0000-0000-0000-000000000001","model":"echo-nano","profile":"original"}"#;

    let binding: CardBinding = serde_json::from_str(json).unwrap();

    assert_eq!(binding.model, ModelName::EchoNano);
    assert_eq!(binding.profile, Profile::Original);
    assert_eq!(serde_json::to_string(&binding).unwrap(), json);
}
