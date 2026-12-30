//! Playlists on the Card (spec "Testing Decisions", Seam 1): `sync` against
//! the in-memory fake Server and a temp dir as the Card. Tests look at the
//! M3U files that end up on the Card and at the report.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use amaterasu_sync::api::ServerIdentity;
use amaterasu_sync::card::{
    Card, CardBinding, FixedFreeSpace, Profile, SelectionEntry, SelectionKind,
};
use amaterasu_sync::engine::{sync, SyncOptions};
use amaterasu_sync::fake::FakeServer;
use amaterasu_sync::model::ModelName;
use tempfile::TempDir;
use uuid::Uuid;

const GB: u64 = 1_000_000_000;
const ROAD_TRIP: u128 = 0x7;

fn id(n: u128) -> Uuid {
    Uuid::from_u128(n)
}

fn account() -> Uuid {
    id(0xACC)
}

fn identity() -> ServerIdentity {
    ServerIdentity {
        instance_id: "server-1".to_owned(),
        account_id: account(),
    }
}

fn playlist_entry(n: u128) -> SelectionEntry {
    SelectionEntry {
        kind: SelectionKind::Playlist,
        id: Some(id(n)),
    }
}

fn audio(n: u128, len: usize) -> Vec<u8> {
    format!("{n}:").bytes().cycle().take(len).collect()
}

fn album_path(n: u128) -> String {
    format!("Music/Artist/Album (2001)/01-{n:02} - Song {n}.mp3")
}

/// A Server with tracks 1..=count, tagged `Artist - Song n`, and the
/// "Road Trip" playlist listing `order`.
fn server_with(count: u128, order: &[u128]) -> FakeServer {
    let server = FakeServer::new(identity());
    for n in 1..=count {
        server.put_track(id(n), &album_path(n), "v1", audio(n, 1_000));
        server.tag_track(id(n), "Artist", &format!("Song {n}"));
    }
    server.put_playlist(id(ROAD_TRIP), "Road Trip", "Road Trip");
    server.select(
        playlist_entry(ROAD_TRIP),
        order.iter().copied().map(id).collect(),
    );
    server
}

/// A blank Card selecting the "Road Trip" playlist.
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
    card.add_to_selection(playlist_entry(ROAD_TRIP)).unwrap();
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

fn text(root: &Path, path: &str) -> String {
    String::from_utf8(fs::read(root.join(path)).unwrap()).unwrap()
}

#[test]
fn a_selected_playlist_is_written_in_order_as_m3u_at_the_card_root() {
    let server = server_with(3, &[3, 1, 2]);
    let (dir, card) = blank_card();

    let report = sync(&server, &card, &options()).unwrap();

    assert_eq!(
        text(dir.path(), "Road Trip.m3u"),
        "#EXTM3U\n\
         #EXTINF:200,Artist - Song 3\n\
         Music/Artist/Album (2001)/01-03 - Song 3.mp3\n\
         #EXTINF:200,Artist - Song 1\n\
         Music/Artist/Album (2001)/01-01 - Song 1.mp3\n\
         #EXTINF:200,Artist - Song 2\n\
         Music/Artist/Album (2001)/01-02 - Song 2.mp3\n"
    );
    assert_eq!(report.playlists_written, 1);
    assert!(!report.has_failures());
}

#[test]
fn a_reordered_playlist_is_rewritten_and_an_unchanged_one_left_alone() {
    let server = server_with(2, &[1, 2]);
    let (dir, card) = blank_card();
    sync(&server, &card, &options()).unwrap();

    let again = sync(&server, &card, &options()).unwrap();
    assert_eq!(again.playlists_written, 0);

    server.select(playlist_entry(ROAD_TRIP), vec![id(2), id(1)]);
    let report = sync(&server, &card, &options()).unwrap();

    assert_eq!(report.playlists_written, 1);
    assert_eq!(report.bytes_written, 0);
    assert_eq!(
        text(dir.path(), "Road Trip.m3u"),
        "#EXTM3U\n\
         #EXTINF:200,Artist - Song 2\n\
         Music/Artist/Album (2001)/01-02 - Song 2.mp3\n\
         #EXTINF:200,Artist - Song 1\n\
         Music/Artist/Album (2001)/01-01 - Song 1.mp3\n"
    );
}

#[test]
fn a_playlist_that_leaves_the_selection_is_deleted_with_its_tracks() {
    let server = server_with(2, &[1, 2]);
    let (dir, card) = blank_card();
    sync(&server, &card, &options()).unwrap();

    card.remove_from_selection(&playlist_entry(ROAD_TRIP))
        .unwrap();
    let report = sync(&server, &card, &options()).unwrap();

    assert_eq!(report.playlists_deleted, 1);
    assert!(files(dir.path()).is_empty());
    assert!(card.manifest().unwrap().playlists.is_empty());
}

#[test]
fn a_failed_track_is_omitted_from_the_playlist_and_added_once_it_lands() {
    let server = server_with(3, &[1, 2, 3]);
    server.fail_permanently(id(2));
    let (dir, card) = blank_card();

    let report = sync(&server, &card, &options()).unwrap();

    assert!(report.has_failures());
    assert_eq!(
        report
            .omitted
            .iter()
            .map(|o| (o.playlist_path.as_str(), o.track_id))
            .collect::<Vec<_>>(),
        vec![("Road Trip.m3u", id(2))]
    );
    assert_eq!(
        text(dir.path(), "Road Trip.m3u"),
        "#EXTM3U\n\
         #EXTINF:200,Artist - Song 1\n\
         Music/Artist/Album (2001)/01-01 - Song 1.mp3\n\
         #EXTINF:200,Artist - Song 3\n\
         Music/Artist/Album (2001)/01-03 - Song 3.mp3\n"
    );

    let server = server_with(3, &[1, 2, 3]);
    let report = sync(&server, &card, &options()).unwrap();

    assert!(report.omitted.is_empty());
    assert_eq!(report.playlists_written, 1);
    assert!(text(dir.path(), "Road Trip.m3u").contains("01-02 - Song 2.mp3"));
}

#[test]
fn a_foreign_playlist_file_is_never_touched() {
    let server = server_with(1, &[1]);
    let (dir, card) = blank_card();
    fs::write(dir.path().join("Road Trip.m3u"), "mine\n").unwrap();
    fs::write(dir.path().join("Other.m3u"), "also mine\n").unwrap();

    let report = sync(&server, &card, &options()).unwrap();

    assert!(report.has_failures());
    assert_eq!(report.failed_playlists[0].path, "Road Trip.m3u");
    assert_eq!(text(dir.path(), "Road Trip.m3u"), "mine\n");
    assert_eq!(text(dir.path(), "Other.m3u"), "also mine\n");

    card.remove_from_selection(&playlist_entry(ROAD_TRIP))
        .unwrap();
    sync(&server, &card, &options()).unwrap();
    assert_eq!(text(dir.path(), "Road Trip.m3u"), "mine\n");
}

#[test]
fn a_playlist_follows_its_tracks_when_they_move_or_are_retagged() {
    let server = server_with(2, &[1, 2]);
    let (dir, card) = blank_card();
    sync(&server, &card, &options()).unwrap();

    server.put_track(id(1), "Music/Other/One.mp3", "v1", audio(1, 1_000));
    server.tag_track(id(1), "Artist", "Song 1");
    server.put_track(id(2), &album_path(2), "v2", audio(2, 1_000));
    server.tag_track(id(2), "Artist", "Song Two");
    let report = sync(&server, &card, &options()).unwrap();

    assert_eq!((report.moved, report.replaced), (1, 1));
    assert_eq!(
        text(dir.path(), "Road Trip.m3u"),
        "#EXTM3U\n\
         #EXTINF:200,Artist - Song 1\n\
         Music/Other/One.mp3\n\
         #EXTINF:200,Artist - Song Two\n\
         Music/Artist/Album (2001)/01-02 - Song 2.mp3\n"
    );
}

/// Edit `.amaterasu/card.json` by hand, as a user would, setting
/// `playlistStyle` to `style`.
fn set_style(dir: &Path, style: serde_json::Value) {
    let path = dir.join(".amaterasu/card.json");
    let mut binding: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    binding["playlistStyle"] = style;
    fs::write(&path, serde_json::to_vec_pretty(&binding).unwrap()).unwrap();
}

#[test]
fn the_card_binding_overrides_the_playlist_style() {
    let server = server_with(1, &[1]);
    let (dir, card) = blank_card();
    set_style(
        dir.path(),
        serde_json::json!({
            "location": "Playlists",
            "extension": "m3u8",
            "separator": "\\",
            "relativeBase": "playlistFolder",
            "bom": true
        }),
    );

    sync(&server, &card, &options()).unwrap();

    assert_eq!(
        text(dir.path(), "Playlists/Road Trip.m3u8"),
        "\u{FEFF}#EXTM3U\n\
         #EXTINF:200,Artist - Song 1\n\
         ..\\Music\\Artist\\Album (2001)\\01-01 - Song 1.mp3\n"
    );
    assert!(!dir.path().join("Road Trip.m3u").exists());
}

#[test]
fn changing_the_style_on_a_synced_card_rewrites_its_playlists() {
    let server = server_with(1, &[1]);
    let (dir, card) = blank_card();
    sync(&server, &card, &options()).unwrap();

    set_style(dir.path(), serde_json::json!({ "bom": true }));
    let report = sync(&server, &card, &options()).unwrap();
    assert_eq!(report.playlists_written, 1);
    assert!(text(dir.path(), "Road Trip.m3u").starts_with("\u{FEFF}#EXTM3U\n"));

    set_style(dir.path(), serde_json::json!({ "location": "Lists" }));
    sync(&server, &card, &options()).unwrap();
    assert_eq!(
        files(dir.path())
            .keys()
            .filter(|p| p.ends_with(".m3u"))
            .collect::<Vec<_>>(),
        vec!["Lists/Road Trip.m3u"]
    );
}

#[test]
fn a_playlist_over_the_entry_limit_is_written_whole_with_a_warning() {
    let server = server_with(3, &[1, 2, 3]);
    let (dir, card) = blank_card();
    set_style(dir.path(), serde_json::json!({ "entryLimit": 2 }));

    let dry = sync(
        &server,
        &card,
        &SyncOptions {
            dry_run: true,
            ..options()
        },
    )
    .unwrap();
    let report = sync(&server, &card, &options()).unwrap();

    for r in [&dry, &report] {
        assert_eq!(
            r.long_playlists
                .iter()
                .map(|l| (l.name.as_str(), l.entries, l.limit))
                .collect::<Vec<_>>(),
            vec![("Road Trip", 3, 2)]
        );
    }
    assert!(!report.has_failures());
    assert_eq!(
        text(dir.path(), "Road Trip.m3u").matches("#EXTINF").count(),
        3
    );
}

#[test]
fn echo_nano_sets_no_entry_limit() {
    let server = server_with(3, &[1, 2, 3]);
    let (_dir, card) = blank_card();

    let report = sync(&server, &card, &options()).unwrap();

    assert!(report.long_playlists.is_empty());
}

#[test]
fn an_untagged_track_is_labelled_with_its_file_name() {
    let server = server_with(1, &[1]);
    server.put_track(id(1), &album_path(1), "v1", audio(1, 1_000));
    let (dir, card) = blank_card();

    sync(&server, &card, &options()).unwrap();

    assert!(text(dir.path(), "Road Trip.m3u").contains("#EXTINF:200,01-01 - Song 1\n"));
}
