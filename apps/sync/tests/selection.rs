//! What the CLI works out from a Card Listing and the library: which item a
//! typed name means, and what each Card Selection entry costs.

use amaterasu_sync::card::SelectionKind;
use amaterasu_sync::http::Candidate;
use amaterasu_sync::listing::{CardListing, ListedTrack};
use amaterasu_sync::selection::{entry_totals, format_bytes, largest_entries, pick, EntryTotals};
use uuid::Uuid;

fn candidate(n: u128, name: &str, detail: Option<&str>) -> Candidate {
    Candidate {
        id: Uuid::from_u128(n),
        name: name.to_owned(),
        detail: detail.map(str::to_owned),
    }
}

#[test]
fn an_exact_name_wins_over_partial_matches_whatever_the_case() {
    let found = pick(
        SelectionKind::Collection,
        "echo nano",
        vec![
            candidate(1, "Echo Nano extras", None),
            candidate(2, "Echo Nano", None),
        ],
    )
    .unwrap();

    assert_eq!(found.id, Uuid::from_u128(2));
}

#[test]
fn a_single_partial_match_is_taken() {
    let found = pick(
        SelectionKind::Playlist,
        "road",
        vec![candidate(1, "Road Trip", None)],
    )
    .unwrap();

    assert_eq!(found.id, Uuid::from_u128(1));
}

#[test]
fn several_partial_matches_are_listed_instead_of_guessed() {
    let err = pick(
        SelectionKind::Playlist,
        "trip",
        vec![
            candidate(1, "Road Trip", None),
            candidate(2, "Trip Hop", None),
        ],
    )
    .unwrap_err();

    assert!(err.contains("Road Trip"), "{err}");
    assert!(err.contains("Trip Hop"), "{err}");
    assert!(err.contains("--id"), "{err}");
}

#[test]
fn same_named_items_are_told_apart_by_detail_and_id() {
    let err = pick(
        SelectionKind::Album,
        "Greatest Hits",
        vec![
            candidate(1, "Greatest Hits", Some("1998")),
            candidate(2, "Greatest Hits", Some("2004")),
        ],
    )
    .unwrap_err();

    assert!(err.contains("1998"), "{err}");
    assert!(err.contains(&Uuid::from_u128(2).to_string()), "{err}");
}

#[test]
fn nothing_found_says_what_was_looked_for() {
    let err = pick(SelectionKind::Artist, "Nobody", vec![]).unwrap_err();

    assert_eq!(err, "no artist named \"Nobody\"");
}

fn track(n: u128, bytes: u64, entries: &[u32]) -> ListedTrack {
    ListedTrack {
        track_id: Uuid::from_u128(n),
        path: format!("Music/{n}.mp3"),
        version: "v".to_owned(),
        duration_ms: 1_000,
        estimated_bytes: bytes,
        artist: None,
        title: None,
        entries: entries.to_vec(),
    }
}

fn listing(tracks: Vec<ListedTrack>) -> CardListing {
    CardListing {
        instance_id: "srv".to_owned(),
        profile: "mp3-320".to_owned(),
        tracks,
        playlists: vec![],
        missing_entries: vec![],
    }
}

#[test]
fn each_entry_counts_the_tracks_it_names_and_what_only_it_brings() {
    let listing = listing(vec![
        track(1, 100, &[0, 1]),
        track(2, 200, &[0]),
        track(3, 400, &[1]),
    ]);

    let totals = entry_totals(&listing, 3);

    assert_eq!(
        totals,
        vec![
            EntryTotals {
                tracks: 2,
                bytes: 300,
                only_here_tracks: 1,
                only_here_bytes: 200,
            },
            EntryTotals {
                tracks: 2,
                bytes: 500,
                only_here_tracks: 1,
                only_here_bytes: 400,
            },
            EntryTotals::default(),
        ]
    );
}

#[test]
fn indices_past_the_selection_are_ignored() {
    let totals = entry_totals(&listing(vec![track(1, 100, &[5])]), 1);

    assert_eq!(totals, vec![EntryTotals::default()]);
}

#[test]
fn the_largest_entries_come_first() {
    let listing = listing(vec![
        track(1, 100, &[0]),
        track(2, 900, &[1]),
        track(3, 500, &[2]),
    ]);

    let largest: Vec<usize> = largest_entries(&listing, 3, 2)
        .into_iter()
        .map(|(index, _)| index)
        .collect();

    assert_eq!(largest, vec![1, 2]);
}

#[test]
fn bytes_read_as_decimal_units() {
    assert_eq!(format_bytes(999), "999 B");
    assert_eq!(format_bytes(1_500), "1.5 kB");
    assert_eq!(format_bytes(8_000_000), "8.0 MB");
    assert_eq!(format_bytes(12_340_000_000), "12.3 GB");
}

#[test]
fn an_over_budget_refusal_names_the_largest_entries() {
    use amaterasu_sync::card::SelectionEntry;
    use amaterasu_sync::selection::largest_entries_text;

    let entries = vec![
        SelectionEntry {
            kind: SelectionKind::Collection,
            id: Some(Uuid::from_u128(1)),
        },
        SelectionEntry {
            kind: SelectionKind::Favorites,
            id: None,
        },
        SelectionEntry {
            kind: SelectionKind::Playlist,
            id: Some(Uuid::from_u128(3)),
        },
    ];
    let listing = listing(vec![
        track(1, 2_000_000, &[0, 1]),
        track(2, 9_000_000, &[0]),
        track(3, 500_000, &[2]),
    ]);
    let names = |e: &SelectionEntry| match e.kind {
        SelectionKind::Collection => Some("Echo Nano".to_owned()),
        _ => None,
    };

    let text = largest_entries_text(&listing, &entries, names, 2);

    assert_eq!(
        text,
        "Largest selection entries:\n  \
         collection \"Echo Nano\": 2 tracks, 11.0 MB (9.0 MB only from it)\n  \
         favourites: 1 tracks, 2.0 MB (0 B only from it)"
    );
}
