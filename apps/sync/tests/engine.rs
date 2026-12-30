//! The sync engine (spec "Testing Decisions", Seam 1): `sync` against the
//! in-memory fake Server and a temp dir as the Card. Tests look only at what
//! ends up on the Card and at the report.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use amaterasu_sync::api::ServerIdentity;
use amaterasu_sync::card::{
    staged_move_path, Card, CardBinding, FixedFreeSpace, Profile, SelectionEntry, SelectionKind,
};
use amaterasu_sync::engine::{sync, SyncError, SyncOptions};
use amaterasu_sync::fake::FakeServer;
use amaterasu_sync::model::ModelName;
use amaterasu_sync::plan::Action;
use tempfile::TempDir;
use uuid::Uuid;

const GB: u64 = 1_000_000_000;

fn id(n: u128) -> Uuid {
    Uuid::from_u128(n)
}

fn account() -> Uuid {
    id(0xACC)
}

fn collection() -> SelectionEntry {
    SelectionEntry {
        kind: SelectionKind::Collection,
        id: Some(id(0xC01)),
    }
}

fn identity() -> ServerIdentity {
    ServerIdentity {
        instance_id: "server-1".to_owned(),
        account_id: account(),
    }
}

/// Distinct bytes per track and version, so a replace is visible on disk.
fn audio(n: u128, version: &str, len: usize) -> Vec<u8> {
    let seed = format!("{n}:{version}:");
    seed.bytes().cycle().take(len).collect()
}

/// A Server whose collection lists tracks 1..=count under one album.
fn server_with(count: u128) -> FakeServer {
    let server = FakeServer::new(identity());
    for n in 1..=count {
        server.put_track(
            id(n),
            &album_path(n),
            "v1",
            audio(n, "v1", 1_000 + n as usize),
        );
    }
    server.select(collection(), (1..=count).map(id).collect());
    server
}

fn album_path(n: u128) -> String {
    format!("Music/Artist/Album (2001)/01-{n:02} - Song {n}.mp3")
}

/// A blank Card bound to the fake Server, selecting the collection.
fn blank_card() -> (TempDir, Card) {
    let dir = TempDir::new().unwrap();
    let card = Card::with_free_space(dir.path(), FixedFreeSpace(100 * GB));
    card.init(&CardBinding::new(
        "server-1",
        account(),
        ModelName::EchoNano,
        Profile::Mp3_320,
    ))
    .unwrap();
    card.add_to_selection(collection()).unwrap();
    (dir, card)
}

fn options() -> SyncOptions<'static> {
    SyncOptions {
        retry_delay: std::time::Duration::ZERO,
        ..SyncOptions::default()
    }
}

/// Every file on the Card outside `.amaterasu/`, by `/`-separated path.
fn files(root: &Path) -> BTreeMap<String, Vec<u8>> {
    fn walk(root: &Path, dir: &Path, out: &mut BTreeMap<String, Vec<u8>>) {
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            let rel = path.strip_prefix(root).unwrap();
            if rel.starts_with(".amaterasu") {
                continue;
            }
            if path.is_dir() {
                walk(root, &path, out);
            } else {
                let key = rel
                    .components()
                    .map(|c| c.as_os_str().to_string_lossy().into_owned())
                    .collect::<Vec<_>>()
                    .join("/");
                out.insert(key, fs::read(&path).unwrap());
            }
        }
    }
    let mut out = BTreeMap::new();
    walk(root, root, &mut out);
    out
}

#[test]
fn first_sync_writes_every_selected_track_onto_a_blank_card() {
    let server = server_with(3);
    let (dir, card) = blank_card();

    let report = sync(&server, &card, &options()).unwrap();

    let expected: BTreeMap<String, Vec<u8>> = (1..=3)
        .map(|n| (album_path(n), audio(n, "v1", 1_000 + n as usize)))
        .collect();
    assert_eq!(files(dir.path()), expected);
    assert_eq!(report.added, 3);
    assert!(!report.has_failures());
    let manifest = card.manifest().unwrap();
    assert_eq!(manifest.tracks.len(), 3);
}

#[test]
fn resync_with_no_changes_writes_zero_bytes() {
    let server = server_with(3);
    let (dir, card) = blank_card();
    sync(&server, &card, &options()).unwrap();
    let before = files(dir.path());
    let downloads = server.downloads();

    let report = sync(&server, &card, &options()).unwrap();

    assert_eq!(server.downloads(), downloads);
    assert_eq!(report.bytes_written, 0);
    assert_eq!(
        (report.added, report.replaced, report.moved, report.deleted),
        (0, 0, 0, 0)
    );
    assert_eq!(files(dir.path()), before);
}

#[test]
fn a_tag_change_replaces_the_file() {
    let server = server_with(3);
    let (dir, card) = blank_card();
    sync(&server, &card, &options()).unwrap();

    server.put_track(id(2), &album_path(2), "v2", audio(2, "v2", 1_500));
    let report = sync(&server, &card, &options()).unwrap();

    assert_eq!(report.replaced, 1);
    assert_eq!(report.added, 0);
    assert_eq!(files(dir.path())[&album_path(2)], audio(2, "v2", 1_500));
    let manifest = card.manifest().unwrap();
    let entry = manifest
        .tracks
        .iter()
        .find(|t| t.track_id == id(2))
        .unwrap();
    assert_eq!((entry.version.as_str(), entry.size), ("v2", 1_500));
}

#[test]
fn a_replace_that_also_renames_leaves_no_old_file() {
    let server = server_with(1);
    let (dir, card) = blank_card();
    sync(&server, &card, &options()).unwrap();

    server.put_track(
        id(1),
        "Music/Artist/Album (2001)/01-01 - Fixed.mp3",
        "v2",
        audio(1, "v2", 900),
    );
    sync(&server, &card, &options()).unwrap();

    let expected: BTreeMap<String, Vec<u8>> = [(
        "Music/Artist/Album (2001)/01-01 - Fixed.mp3".to_owned(),
        audio(1, "v2", 900),
    )]
    .into();
    assert_eq!(files(dir.path()), expected);
}

#[test]
fn a_path_only_change_moves_the_file_without_downloading() {
    let server = server_with(2);
    let (dir, card) = blank_card();
    sync(&server, &card, &options()).unwrap();
    let downloads = server.downloads();

    let renamed = "Music/Artist/Album (2002)/01-01 - Song 1.mp3";
    server.put_track(id(1), renamed, "v1", audio(1, "v1", 1_001));
    let report = sync(&server, &card, &options()).unwrap();

    assert_eq!(report.moved, 1);
    assert_eq!(server.downloads(), downloads);
    let expected: BTreeMap<String, Vec<u8>> = [
        (renamed.to_owned(), audio(1, "v1", 1_001)),
        (album_path(2), audio(2, "v1", 1_002)),
    ]
    .into();
    assert_eq!(files(dir.path()), expected);
}

#[test]
fn two_tracks_can_swap_paths() {
    let server = server_with(2);
    let (dir, card) = blank_card();
    sync(&server, &card, &options()).unwrap();

    server.put_track(id(1), &album_path(2), "v1", audio(1, "v1", 1_001));
    server.put_track(id(2), &album_path(1), "v1", audio(2, "v1", 1_002));
    let report = sync(&server, &card, &options()).unwrap();

    assert_eq!(report.moved, 2);
    assert!(!report.has_failures());
    let expected: BTreeMap<String, Vec<u8>> = [
        (album_path(2), audio(1, "v1", 1_001)),
        (album_path(1), audio(2, "v1", 1_002)),
    ]
    .into();
    assert_eq!(files(dir.path()), expected);
    // And the next run agrees nothing is left to do.
    let again = sync(&server, &card, &options()).unwrap();
    assert_eq!((again.added, again.replaced, again.moved), (0, 0, 0));
}

#[test]
fn removal_from_the_selection_deletes_the_track_and_its_empty_folders() {
    let server = server_with(2);
    let other_album = SelectionEntry {
        kind: SelectionKind::Album,
        id: Some(id(0xA1B)),
    };
    let lonely = "Music/Other Artist/Lonely (1999)/01-01 - Alone.mp3";
    server.put_track(id(9), lonely, "v1", audio(9, "v1", 700));
    server.select(other_album.clone(), vec![id(9)]);
    let (dir, card) = blank_card();
    card.add_to_selection(other_album.clone()).unwrap();
    sync(&server, &card, &options()).unwrap();
    assert!(dir.path().join(lonely).is_file());

    card.remove_from_selection(&other_album).unwrap();
    let report = sync(&server, &card, &options()).unwrap();

    assert_eq!(report.deleted, 1);
    assert!(!dir.path().join("Music/Other Artist").exists());
    assert!(dir.path().join("Music/Artist/Album (2001)").is_dir());
    assert_eq!(card.manifest().unwrap().tracks.len(), 2);
}

#[test]
fn files_the_tool_did_not_write_are_never_touched() {
    let server = server_with(2);
    let (dir, card) = blank_card();
    let root = dir.path();
    fs::create_dir_all(root.join("Music/Artist/Album (2001)")).unwrap();
    fs::write(root.join("Music/Artist/Album (2001)/folder.jpg"), b"mine").unwrap();
    fs::write(root.join("notes.txt"), b"also mine").unwrap();
    // A file of mine sits exactly where track 2 wants to go.
    fs::write(root.join(album_path(2)), b"my own song").unwrap();

    let first = sync(&server, &card, &options()).unwrap();
    assert_eq!(first.added, 1);
    assert_eq!(first.failed.len(), 1);
    assert_eq!(first.failed[0].track_id, id(2));
    assert!(first.has_failures());

    // Everything leaves the selection: only the tool's own file goes.
    card.remove_from_selection(&collection()).unwrap();
    sync(&server, &card, &options()).unwrap();

    let expected: BTreeMap<String, Vec<u8>> = [
        (
            "Music/Artist/Album (2001)/folder.jpg".to_owned(),
            b"mine".to_vec(),
        ),
        (album_path(2), b"my own song".to_vec()),
        ("notes.txt".to_owned(), b"also mine".to_vec()),
    ]
    .into();
    assert_eq!(files(root), expected);
}

#[test]
fn a_card_from_another_account_is_refused_unless_adopted() {
    let server = server_with(1);
    let dir = TempDir::new().unwrap();
    let card = Card::with_free_space(dir.path(), FixedFreeSpace(100 * GB));
    card.init(&CardBinding::new(
        "server-1",
        id(0xB0B),
        ModelName::EchoNano,
        Profile::Mp3_320,
    ))
    .unwrap();
    card.add_to_selection(collection()).unwrap();

    let refused = sync(&server, &card, &options());
    assert!(matches!(refused, Err(SyncError::ForeignCard { .. })));
    assert!(files(dir.path()).is_empty());

    let adopted = sync(
        &server,
        &card,
        &SyncOptions {
            adopt: true,
            ..options()
        },
    )
    .unwrap();
    assert_eq!(adopted.added, 1);
    assert_eq!(card.binding().unwrap().unwrap().account_id, account());
    // Adopted for good: the next run needs no override.
    sync(&server, &card, &options()).unwrap();
}

#[test]
fn a_card_from_another_server_is_refused() {
    let server = server_with(1);
    let dir = TempDir::new().unwrap();
    let card = Card::with_free_space(dir.path(), FixedFreeSpace(100 * GB));
    card.init(&CardBinding::new(
        "server-2",
        account(),
        ModelName::EchoNano,
        Profile::Mp3_320,
    ))
    .unwrap();

    let refused = sync(&server, &card, &options());

    assert!(matches!(refused, Err(SyncError::ForeignCard { .. })));
}

#[test]
fn a_listing_from_another_server_is_refused_unless_adopted() {
    // The session says server-1, but the address now answers as server-2.
    let server = server_with(1);
    server.list_as("server-2");
    let (dir, card) = blank_card();

    let refused = sync(&server, &card, &options());

    let Err(SyncError::ForeignCard {
        card: bound,
        server: answered,
    }) = refused
    else {
        panic!("expected a refusal, got {refused:?}");
    };
    assert_eq!(bound.instance_id, "server-1");
    assert_eq!(answered.instance_id, "server-2");
    assert!(files(dir.path()).is_empty());
    assert_eq!(server.downloads(), 0);

    let adopted = sync(
        &server,
        &card,
        &SyncOptions {
            adopt: true,
            ..options()
        },
    )
    .unwrap();
    assert_eq!(adopted.added, 1);
    assert_eq!(card.binding().unwrap().unwrap().instance_id, "server-2");
}

#[test]
fn a_directory_that_is_not_a_card_is_refused() {
    let server = server_with(1);
    let dir = TempDir::new().unwrap();
    let card = Card::open(dir.path());

    assert!(matches!(
        sync(&server, &card, &options()),
        Err(SyncError::NotACard(_))
    ));
    assert!(fs::read_dir(dir.path()).unwrap().next().is_none());
}

#[test]
fn over_the_track_limit_refuses_without_writing() {
    let server = server_with(8_193);
    let (dir, card) = blank_card();

    let refused = sync(&server, &card, &options());

    let Err(SyncError::OverBudget(overage)) = refused else {
        panic!("expected a refusal, got {refused:?}");
    };
    assert_eq!(overage.tracks_over, Some(1));
    assert!(files(dir.path()).is_empty());
    assert!(card.manifest().unwrap().tracks.is_empty());
    assert_eq!(server.downloads(), 0);
}

#[test]
fn over_the_free_space_refuses_without_writing() {
    let server = server_with(3);
    let dir = TempDir::new().unwrap();
    // 64 MiB margin plus 2 KB: the three ~1 KB tracks do not fit.
    let card = Card::with_free_space(dir.path(), FixedFreeSpace(64 * 1024 * 1024 + 2_000));
    card.init(&CardBinding::new(
        "server-1",
        account(),
        ModelName::EchoNano,
        Profile::Mp3_320,
    ))
    .unwrap();
    card.add_to_selection(collection()).unwrap();

    let refused = sync(&server, &card, &options());

    let Err(SyncError::OverBudget(overage)) = refused else {
        panic!("expected a refusal, got {refused:?}");
    };
    assert_eq!(overage.bytes_over, Some(1_001 + 1_002 + 1_003 - 2_000));
    assert!(files(dir.path()).is_empty());
    assert_eq!(server.downloads(), 0);
}

#[test]
fn a_dry_run_reports_the_plan_and_writes_nothing() {
    let server = server_with(3);
    let (dir, card) = blank_card();
    fs::create_dir_all(dir.path().join(".amaterasu/tmp")).unwrap();
    fs::write(dir.path().join(".amaterasu/tmp/stale.part"), b"x").unwrap();
    let manifest_before = fs::read(dir.path().join(".amaterasu/manifest.json")).unwrap();

    let report = sync(
        &server,
        &card,
        &SyncOptions {
            dry_run: true,
            ..options()
        },
    )
    .unwrap();

    assert!(report.dry_run);
    assert_eq!(report.plan.actions.len(), 3);
    assert_eq!(report.plan.budget.final_track_count, 3);
    assert_eq!(report.plan.budget.bytes_to_write, 1_001 + 1_002 + 1_003);
    assert_eq!(report.added, 0);
    assert!(files(dir.path()).is_empty());
    assert!(dir.path().join(".amaterasu/tmp/stale.part").exists());
    assert_eq!(
        fs::read(dir.path().join(".amaterasu/manifest.json")).unwrap(),
        manifest_before
    );
    assert_eq!(server.downloads(), 0);
}

#[test]
fn an_interrupted_sync_resumes_and_ends_with_a_clean_manifest() {
    let server = server_with(6);
    let (dir, card) = blank_card();
    server.fail_after(Some(2));

    let cut = sync(&server, &card, &options()).unwrap();
    assert_eq!(cut.added, 2);
    assert_eq!(cut.failed.len(), 4);
    assert!(cut.has_failures());
    assert_eq!(card.manifest().unwrap().tracks.len(), 2);

    server.fail_after(None);
    let resumed = sync(&server, &card, &options()).unwrap();

    assert_eq!(resumed.added, 4);
    assert!(!resumed.has_failures());
    assert_eq!(server.downloads(), 6);
    let manifest = card.manifest().unwrap();
    let mut held: Vec<(Uuid, String, u64)> = manifest
        .tracks
        .iter()
        .map(|t| (t.track_id, t.path.clone(), t.size))
        .collect();
    held.sort();
    let expected: Vec<(Uuid, String, u64)> = (1..=6)
        .map(|n| (id(n), album_path(n), 1_000 + n as u64))
        .collect();
    assert_eq!(held, expected);
    assert_eq!(files(dir.path()).len(), 6);
    assert_eq!(
        fs::read_dir(dir.path().join(".amaterasu/tmp"))
            .unwrap()
            .count(),
        0
    );
}

#[test]
fn a_run_cut_between_staging_and_placing_moves_loses_nothing() {
    let server = server_with(2);
    let (dir, card) = blank_card();
    sync(&server, &card, &options()).unwrap();
    let downloads = server.downloads();

    // The two tracks swap paths, and the run dies once both files are staged:
    // the manifest still names the old paths, which are now empty.
    server.put_track(id(1), &album_path(2), "v1", audio(1, "v1", 1_001));
    server.put_track(id(2), &album_path(1), "v1", audio(2, "v1", 1_002));
    for n in [1, 2] {
        fs::rename(
            dir.path().join(album_path(n)),
            dir.path().join(staged_move_path(id(n))),
        )
        .unwrap();
    }

    let preview = sync(
        &server,
        &card,
        &SyncOptions {
            dry_run: true,
            ..options()
        },
    )
    .unwrap();
    assert!(preview
        .plan
        .actions
        .iter()
        .all(|a| matches!(a, Action::Move { .. })));

    let report = sync(&server, &card, &options()).unwrap();

    assert_eq!(server.downloads(), downloads, "nothing is downloaded again");
    assert_eq!(report.moved, 2);
    assert!(!report.has_failures());
    let expected: BTreeMap<String, Vec<u8>> = [
        (album_path(2), audio(1, "v1", 1_001)),
        (album_path(1), audio(2, "v1", 1_002)),
    ]
    .into();
    assert_eq!(files(dir.path()), expected);
    assert_eq!(
        fs::read_dir(dir.path().join(".amaterasu/tmp"))
            .unwrap()
            .count(),
        0
    );
    let again = sync(&server, &card, &options()).unwrap();
    assert!(again.plan.actions.is_empty());
}

#[test]
fn a_staged_move_whose_track_left_the_card_is_cleaned_up() {
    let server = server_with(1);
    let (dir, card) = blank_card();
    let stray = dir.path().join(staged_move_path(id(9)));
    fs::create_dir_all(stray.parent().unwrap()).unwrap();
    fs::write(&stray, vec![0; 4096]).unwrap();

    sync(&server, &card, &options()).unwrap();

    assert!(!stray.exists());
}

#[test]
fn stale_part_files_are_cleaned_up() {
    let server = server_with(1);
    let (dir, card) = blank_card();
    let tmp = dir.path().join(".amaterasu/tmp");
    fs::create_dir_all(&tmp).unwrap();
    fs::write(
        tmp.join("00000000-0000-0000-0000-000000000009.part"),
        vec![0; 4096],
    )
    .unwrap();

    sync(&server, &card, &options()).unwrap();

    assert_eq!(fs::read_dir(&tmp).unwrap().count(), 0);
}

#[test]
fn a_hand_deleted_or_altered_file_is_restored() {
    let server = server_with(3);
    let (dir, card) = blank_card();
    sync(&server, &card, &options()).unwrap();
    let before = files(dir.path());

    fs::remove_file(dir.path().join(album_path(1))).unwrap();
    fs::write(dir.path().join(album_path(3)), b"truncated").unwrap();
    let report = sync(&server, &card, &options()).unwrap();

    assert_eq!(report.added, 2);
    assert_eq!(files(dir.path()), before);
}

#[test]
fn a_track_picked_by_several_entries_is_stored_once() {
    let server = server_with(2);
    let favorites = SelectionEntry {
        kind: SelectionKind::Favorites,
        id: None,
    };
    server.select(favorites.clone(), vec![id(2), id(1)]);
    let (dir, card) = blank_card();
    card.add_to_selection(favorites).unwrap();

    let report = sync(&server, &card, &options()).unwrap();

    assert_eq!(report.added, 2);
    assert_eq!(server.downloads(), 2);
    assert_eq!(report.plan.budget.final_track_count, 2);
    assert_eq!(files(dir.path()).len(), 2);
    assert_eq!(card.manifest().unwrap().tracks.len(), 2);
}

#[test]
fn transient_errors_are_retried() {
    let server = server_with(2);
    server.fail_transiently(id(1), 2);
    let (dir, card) = blank_card();

    let report = sync(&server, &card, &options()).unwrap();

    assert_eq!(report.added, 2);
    assert!(!report.has_failures());
    assert_eq!(files(dir.path())[&album_path(1)], audio(1, "v1", 1_001));
}

#[test]
fn errors_that_persist_are_reported_as_failures() {
    let server = server_with(3);
    server.fail_transiently(id(1), 10);
    server.fail_permanently(id(2));
    let (dir, card) = blank_card();

    let report = sync(&server, &card, &options()).unwrap();

    assert!(report.has_failures());
    let mut failed: Vec<Uuid> = report.failed.iter().map(|f| f.track_id).collect();
    failed.sort();
    assert_eq!(failed, vec![id(1), id(2)]);
    assert_eq!(report.added, 1);
    assert_eq!(
        files(dir.path()).keys().collect::<Vec<_>>(),
        vec![&album_path(3)]
    );
    assert_eq!(
        fs::read_dir(dir.path().join(".amaterasu/tmp"))
            .unwrap()
            .count(),
        0
    );
}

#[test]
fn tracks_missing_on_the_server_are_skipped_and_the_sync_carries_on() {
    let server = server_with(3);
    server.vanish(id(2));
    let gone = SelectionEntry {
        kind: SelectionKind::Playlist,
        id: Some(id(0xDEAD)),
    };
    let (dir, card) = blank_card();
    card.add_to_selection(gone.clone()).unwrap();

    let report = sync(&server, &card, &options()).unwrap();

    assert_eq!(report.added, 2);
    assert_eq!(report.skipped.len(), 1);
    assert_eq!(report.skipped[0].track_id, id(2));
    assert_eq!(report.missing_entries, vec![gone]);
    assert!(!report.has_failures());
    assert_eq!(files(dir.path()).len(), 2);
}

#[test]
fn no_partial_file_ever_appears_under_music() {
    let dir = TempDir::new().unwrap();
    let root = dir.path().to_owned();
    let server = FakeServer::new(identity()).during_download(move |track_id| {
        // Mid-download, every file in the tree is a finished one.
        for (path, bytes) in files(&root) {
            let n = (1..=4).find(|n| album_path(*n) == path).unwrap();
            assert_ne!(id(n), track_id, "{path} is visible while downloading");
            assert_eq!(bytes, audio(n, "v1", 1_000 + n as usize));
        }
    });
    for n in 1..=4 {
        server.put_track(
            id(n),
            &album_path(n),
            "v1",
            audio(n, "v1", 1_000 + n as usize),
        );
    }
    server.select(collection(), (1..=4).map(id).collect());
    server.fail_permanently(id(3));
    let card = Card::with_free_space(dir.path(), FixedFreeSpace(100 * GB));
    card.init(&CardBinding::new(
        "server-1",
        account(),
        ModelName::EchoNano,
        Profile::Mp3_320,
    ))
    .unwrap();
    card.add_to_selection(collection()).unwrap();

    let report = sync(
        &server,
        &card,
        &SyncOptions {
            concurrency: 1,
            ..options()
        },
    )
    .unwrap();

    assert_eq!(report.added, 3);
    assert!(!dir.path().join(album_path(3)).exists());
}

#[test]
fn progress_reports_done_total_and_bytes() {
    let server = server_with(4);
    let (_dir, card) = blank_card();
    let seen = std::sync::Mutex::new(Vec::new());
    let progress = |p: &amaterasu_sync::engine::Progress| seen.lock().unwrap().push(p.clone());

    sync(
        &server,
        &card,
        &SyncOptions {
            progress: Some(&progress),
            ..options()
        },
    )
    .unwrap();

    let seen = seen.into_inner().unwrap();
    let last = seen.last().unwrap();
    assert_eq!((last.done, last.total), (4, 4));
    assert_eq!(last.bytes_total, 1_001 + 1_002 + 1_003 + 1_004);
    assert_eq!(last.bytes_written, last.bytes_total);
    assert!(seen
        .iter()
        .any(|p| p.done < 4 && p.bytes_written > 0 && p.eta().is_some()));
}

#[test]
fn progress_drops_failed_and_skipped_tracks_from_the_bytes_left() {
    let server = server_with(4);
    server.vanish(id(1));
    server.fail_permanently(id(2));
    let (_dir, card) = blank_card();
    let seen = std::sync::Mutex::new(Vec::new());
    let progress = |p: &amaterasu_sync::engine::Progress| seen.lock().unwrap().push(p.clone());

    sync(
        &server,
        &card,
        &SyncOptions {
            progress: Some(&progress),
            ..options()
        },
    )
    .unwrap();

    let seen = seen.into_inner().unwrap();
    let last = seen.last().unwrap();
    assert_eq!((last.done, last.total), (4, 4));
    assert_eq!(last.bytes_total, 1_003 + 1_004);
    assert_eq!(last.bytes_written, last.bytes_total);
    assert_eq!(last.eta(), Some(std::time::Duration::ZERO));
}

#[test]
fn a_profile_override_sticks_to_the_card() {
    let server = server_with(1);
    let (_dir, card) = blank_card();

    sync(
        &server,
        &card,
        &SyncOptions {
            profile: Some(Profile::Original),
            ..options()
        },
    )
    .unwrap();

    assert_eq!(card.binding().unwrap().unwrap().profile, Profile::Original);
}
