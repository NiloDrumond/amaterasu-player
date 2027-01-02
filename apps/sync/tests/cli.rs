//! Argument parsing: what each command line means.

use std::path::PathBuf;

use amaterasu_sync::card::Profile;
use amaterasu_sync::card::SelectionKind;
use amaterasu_sync::cli::{Cli, Command, EntryArg, SelectCommand};
use amaterasu_sync::model::ModelName;
use uuid::Uuid;

fn parse(args: &[&str]) -> Cli {
    Cli::try_parse_args(std::iter::once("amaterasu-sync").chain(args.iter().copied()))
        .unwrap_or_else(|e| panic!("{args:?}: {e}"))
}

fn fails(args: &[&str]) -> bool {
    Cli::try_parse_args(std::iter::once("amaterasu-sync").chain(args.iter().copied())).is_err()
}

#[test]
fn login_takes_the_server_address_and_email() {
    let cli = parse(&[
        "login",
        "https://music.example",
        "--email",
        "me@example.com",
    ]);

    assert_eq!(
        cli.command,
        Command::Login {
            server: "https://music.example".to_owned(),
            email: Some("me@example.com".to_owned()),
            password_stdin: false,
        }
    );
}

#[test]
fn the_card_defaults_to_the_current_directory_and_can_follow_the_command() {
    assert_eq!(parse(&["status"]).card, PathBuf::from("."));
    assert_eq!(
        parse(&["status", "--card", "/mnt/nano"]).card,
        PathBuf::from("/mnt/nano")
    );
}

#[test]
fn init_needs_a_model_and_defaults_to_mp3_320() {
    assert!(fails(&["init"]));
    assert_eq!(
        parse(&["init", "--model", "echo-nano"]).command,
        Command::Init {
            model: ModelName::EchoNano,
            profile: Profile::Mp3_320,
            server: None,
        }
    );
    assert_eq!(
        parse(&["init", "--model", "echo-nano", "--profile", "original"]).command,
        Command::Init {
            model: ModelName::EchoNano,
            profile: Profile::Original,
            server: None,
        }
    );
}

#[test]
fn init_refuses_profiles_the_card_cannot_take() {
    assert!(fails(&[
        "init",
        "--model",
        "echo-nano",
        "--profile",
        "opus-128"
    ]));
    assert!(fails(&["init", "--model", "ipod"]));
}

#[test]
fn profiles_and_models_have_their_wire_names() {
    assert_eq!(Profile::Mp3_320.as_str(), "mp3-320");
    assert_eq!(Profile::Original.as_str(), "original");
    assert_eq!(ModelName::EchoNano.as_str(), "echo-nano");
}

#[test]
fn select_add_names_a_kind_and_a_name() {
    let cli = parse(&["select", "add", "collection", "Echo Nano"]);

    assert_eq!(
        cli.command,
        Command::Select(SelectCommand::Add(EntryArg {
            kind: SelectionKind::Collection,
            name: Some("Echo Nano".to_owned()),
            id: None,
        }))
    );
}

#[test]
fn favourites_need_no_name_and_take_either_spelling() {
    for word in ["favourites", "favorites", "Favourites"] {
        let cli = parse(&["select", "add", word]);

        assert_eq!(
            cli.command,
            Command::Select(SelectCommand::Add(EntryArg {
                kind: SelectionKind::Favorites,
                name: None,
                id: None,
            }))
        );
    }
}

#[test]
fn every_kind_is_printed_as_the_word_that_is_typed() {
    for (kind, word) in [
        (SelectionKind::Collection, "collection"),
        (SelectionKind::Playlist, "playlist"),
        (SelectionKind::Favorites, "favourites"),
        (SelectionKind::Album, "album"),
        (SelectionKind::Artist, "artist"),
    ] {
        assert_eq!(kind.word(), word);
        assert_eq!(SelectionKind::from_word(word), Some(kind));
    }
    assert!(fails(&["select", "add", "genre", "x"]));
}

#[test]
fn an_id_can_stand_in_for_a_name() {
    let id = "00000000-0000-0000-0000-00000000000a";
    let cli = parse(&["select", "remove", "album", "--id", id]);

    assert_eq!(
        cli.command,
        Command::Select(SelectCommand::Remove(EntryArg {
            kind: SelectionKind::Album,
            name: None,
            id: Some(Uuid::from_u128(10)),
        }))
    );
}

#[test]
fn a_name_and_an_id_together_are_refused() {
    assert!(fails(&[
        "select",
        "add",
        "album",
        "X",
        "--id",
        "00000000-0000-0000-0000-00000000000a"
    ]));
}

#[test]
fn an_entry_checks_that_named_kinds_have_a_name_or_id() {
    let bare = EntryArg {
        kind: SelectionKind::Playlist,
        name: None,
        id: None,
    };
    let favourites_with_name = EntryArg {
        kind: SelectionKind::Favorites,
        name: Some("x".to_owned()),
        id: None,
    };

    assert!(bare.validate().is_err());
    assert!(favourites_with_name.validate().is_err());
}

#[test]
fn select_list_parses() {
    assert_eq!(
        parse(&["select", "list"]).command,
        Command::Select(SelectCommand::List)
    );
}

#[test]
fn sync_defaults_to_two_downloads_at_a_time() {
    assert_eq!(
        parse(&["sync"]).command,
        Command::Sync {
            dry_run: false,
            concurrency: 2,
            adopt: false,
            profile: None,
        }
    );
}

#[test]
fn sync_takes_dry_run_concurrency_adopt_and_profile() {
    assert_eq!(
        parse(&[
            "sync",
            "--dry-run",
            "--concurrency",
            "4",
            "--adopt",
            "--profile",
            "original"
        ])
        .command,
        Command::Sync {
            dry_run: true,
            concurrency: 4,
            adopt: true,
            profile: Some(Profile::Original),
        }
    );
}

#[test]
fn concurrency_is_at_least_one() {
    assert!(fails(&["sync", "--concurrency", "0"]));
}
