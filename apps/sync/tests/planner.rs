//! The planner, through its public function only.

use amaterasu_sync::card::{CardManifest, ManifestPlaylist, ManifestTrack};
use amaterasu_sync::listing::{CardListing, ListedPlaylist, ListedTrack};
use amaterasu_sync::model::PlayerModel;
use amaterasu_sync::plan::{plan, Action, ObservedFiles, Plan, PlanInput};
use uuid::Uuid;

const GB: u64 = 1_000_000_000;

fn id(n: u128) -> Uuid {
    Uuid::from_u128(n)
}

fn track(n: u128, path: &str, version: &str, bytes: u64) -> ListedTrack {
    ListedTrack {
        track_id: id(n),
        path: path.to_owned(),
        version: version.to_owned(),
        duration_ms: 200_000,
        estimated_bytes: bytes,
        artist: None,
        title: None,
        entries: vec![],
    }
}

fn listing(tracks: Vec<ListedTrack>) -> CardListing {
    CardListing {
        instance_id: "server-1".to_owned(),
        profile: "mp3-320".to_owned(),
        tracks,
        playlists: vec![],
        missing_entries: vec![],
    }
}

fn written(n: u128, path: &str, version: &str, size: u64) -> ManifestTrack {
    ManifestTrack {
        track_id: id(n),
        path: path.to_owned(),
        version: version.to_owned(),
        size,
        written_at_ms: 1,
    }
}

fn manifest(tracks: Vec<ManifestTrack>) -> CardManifest {
    CardManifest {
        tracks,
        ..CardManifest::new()
    }
}

/// The Card holds every manifest file intact.
fn intact(manifest: &CardManifest) -> ObservedFiles {
    manifest
        .tracks
        .iter()
        .map(|t| (t.path.clone(), t.size))
        .chain(manifest.playlists.iter().map(|p| (p.path.clone(), p.size)))
        .collect()
}

fn run(listing: &CardListing, manifest: &CardManifest, observed: &ObservedFiles) -> Plan {
    plan(&PlanInput {
        listing,
        manifest,
        observed,
        model: &PlayerModel::echo_nano(),
        free_space: 100 * GB,
    })
}

#[test]
fn blank_card_adds_every_listed_track() {
    let listing = listing(vec![
        track(1, "Music/A/X (2001)/01-01 - One.mp3", "v1", 8_000_000),
        track(2, "Music/A/X (2001)/01-02 - Two.mp3", "v1", 9_000_000),
    ]);
    let empty = CardManifest::new();

    let plan = run(&listing, &empty, &ObservedFiles::new());

    assert_eq!(
        plan.actions,
        vec![
            Action::Add {
                track_id: id(1),
                path: "Music/A/X (2001)/01-01 - One.mp3".to_owned(),
                version: "v1".to_owned(),
                estimated_bytes: 8_000_000,
            },
            Action::Add {
                track_id: id(2),
                path: "Music/A/X (2001)/01-02 - Two.mp3".to_owned(),
                version: "v1".to_owned(),
                estimated_bytes: 9_000_000,
            },
        ]
    );
    assert_eq!(plan.budget.bytes_to_write, 17_000_000);
    assert_eq!(plan.budget.final_track_count, 2);
    assert!(plan.budget.check().is_ok());
}

#[test]
fn unchanged_card_plans_nothing() {
    let path = "Music/A/X (2001)/01-01 - One.mp3";
    let listing = listing(vec![track(1, path, "v1", 8_000_000)]);
    let card = manifest(vec![written(1, path, "v1", 7_900_000)]);

    let plan = run(&listing, &card, &intact(&card));

    assert_eq!(plan.actions, vec![]);
    assert_eq!(plan.budget.bytes_to_write, 0);
    assert_eq!(plan.budget.final_track_count, 1);
}

#[test]
fn new_version_replaces_the_file() {
    let path = "Music/A/X (2001)/01-01 - One.mp3";
    let listing = listing(vec![track(1, path, "v2", 8_100_000)]);
    let card = manifest(vec![written(1, path, "v1", 7_900_000)]);

    let plan = run(&listing, &card, &intact(&card));

    assert_eq!(
        plan.actions,
        vec![Action::Replace {
            track_id: id(1),
            old_path: path.to_owned(),
            path: path.to_owned(),
            version: "v2".to_owned(),
            estimated_bytes: 8_100_000,
        }]
    );
    assert_eq!(plan.budget.bytes_to_write, 8_100_000);
    assert_eq!(plan.budget.bytes_freed, 7_900_000);
}

#[test]
fn same_version_at_a_new_path_moves_without_downloading() {
    let listing = listing(vec![track(
        1,
        "Music/B/X (2001)/01-01 - One.mp3",
        "v1",
        8_000_000,
    )]);
    let card = manifest(vec![written(
        1,
        "Music/A/X (2001)/01-01 - One.mp3",
        "v1",
        7_900_000,
    )]);

    let plan = run(&listing, &card, &intact(&card));

    assert_eq!(
        plan.actions,
        vec![Action::Move {
            track_id: id(1),
            from: "Music/A/X (2001)/01-01 - One.mp3".to_owned(),
            to: "Music/B/X (2001)/01-01 - One.mp3".to_owned(),
        }]
    );
    assert_eq!(plan.budget.bytes_to_write, 0);
}

#[test]
fn track_that_left_the_selection_is_deleted_and_frees_its_bytes() {
    let card = manifest(vec![written(
        1,
        "Music/A/X (2001)/01-01 - One.mp3",
        "v1",
        7_900_000,
    )]);

    let plan = run(&listing(vec![]), &card, &intact(&card));

    assert_eq!(
        plan.actions,
        vec![Action::Delete {
            track_id: id(1),
            path: "Music/A/X (2001)/01-01 - One.mp3".to_owned(),
        }]
    );
    assert_eq!(plan.budget.bytes_freed, 7_900_000);
    assert_eq!(plan.budget.final_track_count, 0);
}

#[test]
fn files_not_in_the_manifest_are_never_touched() {
    let mine = "Music/A/X (2001)/01-01 - One.mp3";
    let theirs = "Music/Mine/song.mp3";
    let listing = listing(vec![track(1, mine, "v1", 8_000_000)]);
    let card = manifest(vec![written(1, mine, "v1", 7_900_000)]);
    let mut observed = intact(&card);
    observed.insert(theirs.to_owned(), 5_000_000);
    observed.insert("Party.m3u".to_owned(), 300);

    let plan = run(&listing, &card, &observed);

    assert_eq!(plan.actions, vec![]);
}

#[test]
fn hand_deleted_file_is_added_again() {
    let path = "Music/A/X (2001)/01-01 - One.mp3";
    let listing = listing(vec![track(1, path, "v1", 8_000_000)]);
    let card = manifest(vec![written(1, path, "v1", 7_900_000)]);

    let plan = run(&listing, &card, &ObservedFiles::new());

    assert_eq!(
        plan.actions,
        vec![Action::Add {
            track_id: id(1),
            path: path.to_owned(),
            version: "v1".to_owned(),
            estimated_bytes: 8_000_000,
        }]
    );
    assert_eq!(plan.budget.bytes_freed, 0);
}

#[test]
fn wrong_sized_file_is_added_again_over_itself() {
    let path = "Music/A/X (2001)/01-01 - One.mp3";
    let listing = listing(vec![track(1, path, "v1", 8_000_000)]);
    let card = manifest(vec![written(1, path, "v1", 7_900_000)]);
    let observed = ObservedFiles::from([(path.to_owned(), 1_000)]);

    let plan = run(&listing, &card, &observed);

    assert_eq!(
        plan.actions,
        vec![Action::Add {
            track_id: id(1),
            path: path.to_owned(),
            version: "v1".to_owned(),
            estimated_bytes: 8_000_000,
        }]
    );
    assert_eq!(plan.budget.bytes_freed, 1_000);
}

#[test]
fn wrong_sized_file_at_an_old_path_is_deleted_and_the_track_added_at_the_new_one() {
    let old = "Music/A/X (2001)/01-01 - One.mp3";
    let new = "Music/B/X (2001)/01-01 - One.mp3";
    let listing = listing(vec![track(1, new, "v1", 8_000_000)]);
    let card = manifest(vec![written(1, old, "v1", 7_900_000)]);
    let observed = ObservedFiles::from([(old.to_owned(), 1_000)]);

    let plan = run(&listing, &card, &observed);

    assert_eq!(
        plan.actions,
        vec![
            Action::Delete {
                track_id: id(1),
                path: old.to_owned(),
            },
            Action::Add {
                track_id: id(1),
                path: new.to_owned(),
                version: "v1".to_owned(),
                estimated_bytes: 8_000_000,
            },
        ]
    );
}

#[test]
fn unlisted_manifest_entry_whose_file_is_already_gone_is_deleted_freeing_nothing() {
    let card = manifest(vec![written(
        1,
        "Music/A/X (2001)/01-01 - One.mp3",
        "v1",
        7_900_000,
    )]);

    let plan = run(&listing(vec![]), &card, &ObservedFiles::new());

    assert_eq!(
        plan.actions,
        vec![Action::Delete {
            track_id: id(1),
            path: "Music/A/X (2001)/01-01 - One.mp3".to_owned(),
        }]
    );
    assert_eq!(plan.budget.bytes_freed, 0);
}

#[test]
fn deletes_come_before_moves_before_downloads() {
    let listing = listing(vec![
        track(1, "Music/New/1.mp3", "v1", 1_000),
        track(2, "Music/Moved/2.mp3", "v1", 1_000),
        track(3, "Music/C/3.mp3", "v2", 1_000),
    ]);
    let card = manifest(vec![
        written(2, "Music/B/2.mp3", "v1", 900),
        written(3, "Music/C/3.mp3", "v1", 900),
        written(4, "Music/Gone/4.mp3", "v1", 900),
    ]);

    let plan = run(&listing, &card, &intact(&card));

    let kinds: Vec<&str> = plan
        .actions
        .iter()
        .map(|a| match a {
            Action::Delete { .. } => "delete",
            Action::Move { .. } => "move",
            Action::Add { .. } => "add",
            Action::Replace { .. } => "replace",
            other => panic!("unexpected {other:?}"),
        })
        .collect();
    assert_eq!(kinds, vec!["delete", "move", "add", "replace"]);
}

#[test]
fn a_track_listed_twice_is_planned_and_counted_once() {
    let t = track(1, "Music/A/X (2001)/01-01 - One.mp3", "v1", 8_000_000);
    let listing = listing(vec![t.clone(), t]);

    let plan = run(&listing, &CardManifest::new(), &ObservedFiles::new());

    assert_eq!(plan.actions.len(), 1);
    assert_eq!(plan.budget.final_track_count, 1);
    assert_eq!(plan.budget.bytes_to_write, 8_000_000);
}

fn run_on(
    listing: &CardListing,
    manifest: &CardManifest,
    model: &PlayerModel,
    free_space: u64,
) -> Plan {
    plan(&PlanInput {
        listing,
        manifest,
        observed: &intact(manifest),
        model,
        free_space,
    })
}

fn tracks(count: u128, bytes: u64) -> Vec<ListedTrack> {
    (1..=count)
        .map(|n| track(n, &format!("Music/A/X/{n}.mp3"), "v1", bytes))
        .collect()
}

#[test]
fn echo_nano_indexes_at_most_8192_tracks() {
    let at_limit = listing(tracks(8_192, 1));
    let over = listing(tracks(8_195, 1));
    let nano = PlayerModel::echo_nano();

    let fits = run_on(&at_limit, &CardManifest::new(), &nano, 100 * GB);
    let refused = run_on(&over, &CardManifest::new(), &nano, 100 * GB);

    assert!(fits.budget.check().is_ok());
    let overage = refused.budget.check().unwrap_err();
    assert_eq!(overage.tracks_over, Some(3));
    assert_eq!(overage.bytes_over, None);
    assert_eq!(
        overage.to_string(),
        "8195 tracks is 3 over the echo-nano limit of 8192"
    );
}

#[test]
fn over_free_space_after_the_safety_margin_refuses_with_the_overage() {
    let model = PlayerModel {
        safety_margin_bytes: 100,
        ..PlayerModel::echo_nano()
    };
    let listing = listing(tracks(2, 500));

    let fits = run_on(&listing, &CardManifest::new(), &model, 1_100);
    let refused = run_on(&listing, &CardManifest::new(), &model, 1_050);

    assert!(fits.budget.check().is_ok());
    let overage = refused.budget.check().unwrap_err();
    assert_eq!(overage.bytes_over, Some(50));
    assert_eq!(overage.tracks_over, None);
    assert_eq!(
        overage.to_string(),
        "needs 1000 bytes but only 950 are usable (1050 free, 100 kept as margin): 50 bytes over"
    );
}

#[test]
fn bytes_freed_by_deletes_count_toward_the_free_space() {
    let model = PlayerModel {
        safety_margin_bytes: 0,
        ..PlayerModel::echo_nano()
    };
    let leaving = manifest(vec![written(9, "Music/Old/9.mp3", "v1", 600)]);
    let listing = listing(tracks(2, 500));

    let plan = run_on(&listing, &leaving, &model, 400);

    assert_eq!(plan.budget.bytes_freed, 600);
    assert!(plan.budget.check().is_ok());
}

#[test]
fn both_limits_can_be_exceeded_at_once() {
    let model = PlayerModel {
        track_limit: 1,
        safety_margin_bytes: 0,
        ..PlayerModel::echo_nano()
    };
    let listing = listing(tracks(2, 500));

    let overage = run_on(&listing, &CardManifest::new(), &model, 0)
        .budget
        .check()
        .unwrap_err();

    assert_eq!(overage.tracks_over, Some(1));
    assert_eq!(overage.bytes_over, Some(1_000));
    assert_eq!(
        overage.to_string(),
        "2 tracks is 1 over the echo-nano limit of 1; \
         needs 1000 bytes but only 0 are usable (0 free, 0 kept as margin): 1000 bytes over"
    );
}

fn playlist(n: u128, file_name: &str, track_ids: &[u128]) -> ListedPlaylist {
    ListedPlaylist {
        playlist_id: id(n),
        name: file_name.to_owned(),
        file_name: file_name.to_owned(),
        track_ids: track_ids.iter().copied().map(id).collect(),
    }
}

fn written_playlist(n: u128, path: &str, track_ids: &[u128]) -> ManifestPlaylist {
    ManifestPlaylist {
        playlist_id: id(n),
        path: path.to_owned(),
        track_ids: track_ids.iter().copied().map(id).collect(),
        size: 120,
        written_at_ms: 1,
        style: Some(PlayerModel::echo_nano().playlist_style),
    }
}

/// Two tracks already on the Card, intact.
fn two_tracks_on_card() -> (CardListing, CardManifest) {
    (
        listing(vec![
            track(1, "Music/A/1.mp3", "v1", 1_000),
            track(2, "Music/A/2.mp3", "v1", 1_000),
        ]),
        manifest(vec![
            written(1, "Music/A/1.mp3", "v1", 900),
            written(2, "Music/A/2.mp3", "v1", 900),
        ]),
    )
}

#[test]
fn new_playlist_is_written_at_the_root_as_m3u_in_order() {
    let (mut listing, card) = two_tracks_on_card();
    listing.playlists = vec![playlist(7, "Road Trip", &[2, 1])];

    let plan = run(&listing, &card, &intact(&card));

    assert_eq!(
        plan.actions,
        vec![Action::WritePlaylist {
            playlist_id: id(7),
            path: "Road Trip.m3u".to_owned(),
            track_ids: vec![id(2), id(1)],
        }]
    );
}

#[test]
fn playlist_style_sets_location_and_extension() {
    let (mut listing, card) = two_tracks_on_card();
    listing.playlists = vec![playlist(7, "Road Trip", &[1])];
    let mut model = PlayerModel::echo_nano();
    model.playlist_style.location = "Playlists".to_owned();
    model.playlist_style.extension = "m3u8".to_owned();

    let plan = run_on(&listing, &card, &model, 100 * GB);

    assert_eq!(
        plan.actions,
        vec![Action::WritePlaylist {
            playlist_id: id(7),
            path: "Playlists/Road Trip.m3u8".to_owned(),
            track_ids: vec![id(1)],
        }]
    );
}

#[test]
fn unchanged_playlist_is_left_alone() {
    let (mut listing, mut card) = two_tracks_on_card();
    listing.playlists = vec![playlist(7, "Road Trip", &[2, 1])];
    card.playlists = vec![written_playlist(7, "Road Trip.m3u", &[2, 1])];

    let plan = run(&listing, &card, &intact(&card));

    assert_eq!(plan.actions, vec![]);
}

#[test]
fn reordered_playlist_is_rewritten() {
    let (mut listing, mut card) = two_tracks_on_card();
    listing.playlists = vec![playlist(7, "Road Trip", &[1, 2])];
    card.playlists = vec![written_playlist(7, "Road Trip.m3u", &[2, 1])];

    let plan = run(&listing, &card, &intact(&card));

    assert_eq!(
        plan.actions,
        vec![Action::WritePlaylist {
            playlist_id: id(7),
            path: "Road Trip.m3u".to_owned(),
            track_ids: vec![id(1), id(2)],
        }]
    );
}

#[test]
fn hand_deleted_playlist_file_is_written_again() {
    let (mut listing, mut card) = two_tracks_on_card();
    listing.playlists = vec![playlist(7, "Road Trip", &[2, 1])];
    card.playlists = vec![written_playlist(7, "Road Trip.m3u", &[2, 1])];
    let mut observed = intact(&card);
    observed.remove("Road Trip.m3u");

    let plan = run(&listing, &card, &observed);

    assert_eq!(
        plan.actions,
        vec![Action::WritePlaylist {
            playlist_id: id(7),
            path: "Road Trip.m3u".to_owned(),
            track_ids: vec![id(2), id(1)],
        }]
    );
}

#[test]
fn playlist_that_left_the_selection_is_deleted() {
    let (listing, mut card) = two_tracks_on_card();
    card.playlists = vec![written_playlist(7, "Road Trip.m3u", &[2, 1])];

    let plan = run(&listing, &card, &intact(&card));

    assert_eq!(
        plan.actions,
        vec![Action::DeletePlaylist {
            playlist_id: id(7),
            path: "Road Trip.m3u".to_owned(),
        }]
    );
}

#[test]
fn renamed_playlist_deletes_the_old_file_and_writes_the_new_one() {
    let (mut listing, mut card) = two_tracks_on_card();
    listing.playlists = vec![playlist(7, "Long Drive", &[2, 1])];
    card.playlists = vec![written_playlist(7, "Road Trip.m3u", &[2, 1])];

    let plan = run(&listing, &card, &intact(&card));

    assert_eq!(
        plan.actions,
        vec![
            Action::DeletePlaylist {
                playlist_id: id(7),
                path: "Road Trip.m3u".to_owned(),
            },
            Action::WritePlaylist {
                playlist_id: id(7),
                path: "Long Drive.m3u".to_owned(),
                track_ids: vec![id(2), id(1)],
            },
        ]
    );
}

#[test]
fn playlists_are_written_after_every_track_action() {
    let mut listing = listing(vec![track(1, "Music/A/1.mp3", "v1", 1_000)]);
    listing.playlists = vec![playlist(7, "Road Trip", &[1])];

    let plan = run(&listing, &CardManifest::new(), &ObservedFiles::new());

    assert!(matches!(plan.actions.first(), Some(Action::Add { .. })));
    assert!(matches!(
        plan.actions.last(),
        Some(Action::WritePlaylist { .. })
    ));
}

#[test]
fn playlists_count_toward_the_track_limit_only_when_the_model_says_so() {
    let mut listing = listing(tracks(2, 1));
    listing.playlists = vec![playlist(7, "Road Trip", &[1])];
    let uncounted = PlayerModel {
        track_limit: 2,
        ..PlayerModel::echo_nano()
    };
    let counted = PlayerModel {
        playlists_count_toward_limit: true,
        ..uncounted.clone()
    };

    let fits = run_on(&listing, &CardManifest::new(), &uncounted, 100 * GB);
    let refused = run_on(&listing, &CardManifest::new(), &counted, 100 * GB);

    assert!(fits.budget.check().is_ok());
    assert_eq!(refused.budget.check().unwrap_err().tracks_over, Some(1));
}
