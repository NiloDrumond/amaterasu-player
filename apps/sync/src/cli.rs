//! The command line: what the user typed, parsed. No IO here.

use std::ffi::OsString;
use std::path::PathBuf;

use clap::{Args, Parser, Subcommand, ValueEnum};
use uuid::Uuid;

use crate::card::SelectionKind;

/// Keep a portable player's Card in step with part of an Amaterasu library.
#[derive(Debug, Clone, PartialEq, Eq, Parser)]
#[command(name = "amaterasu-sync", version)]
pub struct Cli {
    /// The Card: the directory the player's storage is mounted at.
    #[arg(long, global = true, default_value = ".", value_name = "DIR")]
    pub card: PathBuf,

    #[command(subcommand)]
    pub command: Command,
}

impl Cli {
    /// Parse `args` (the first is the program name).
    pub fn try_parse_args<I, T>(args: I) -> Result<Cli, clap::Error>
    where
        I: IntoIterator<Item = T>,
        T: Into<OsString> + Clone,
    {
        Cli::try_parse_from(args)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Subcommand)]
pub enum Command {
    /// Sign in to a Server and remember the session on this computer.
    Login {
        /// The Server address, e.g. `https://music.example.com`.
        server: String,
        /// The Account's email; asked for when left out.
        #[arg(long)]
        email: Option<String>,
        /// Read the password from the first line of standard input instead
        /// of asking for it.
        #[arg(long)]
        password_stdin: bool,
    },
    /// Make a blank directory a Card bound to the signed-in Server and Account.
    Init {
        /// The Player model whose rules the Card follows.
        #[arg(long, value_enum)]
        model: ModelArg,
        /// The download profile the Card's tracks are fetched in.
        #[arg(long, value_enum, default_value_t = ProfileArg::Mp3_320)]
        profile: ProfileArg,
        /// Which signed-in Server to bind to (address or instance id), when
        /// there is more than one. Defaults to the last one signed in to.
        #[arg(long)]
        server: Option<String>,
    },
    /// Change or show the Card Selection.
    #[command(subcommand)]
    Select(SelectCommand),
    /// Make the Card match its Card Selection.
    Sync {
        /// Show what would change, and whether it fits, without writing.
        #[arg(long)]
        dry_run: bool,
        /// Downloads in flight at once.
        #[arg(long, default_value_t = 2, value_parser = clap::value_parser!(u16).range(1..))]
        concurrency: u16,
        /// Take over a Card bound to another Server or Account.
        #[arg(long)]
        adopt: bool,
        /// Switch the Card to another download profile from now on.
        #[arg(long, value_enum)]
        profile: Option<ProfileArg>,
    },
    /// Show the Card's binding, selection and contents.
    Status,
}

#[derive(Debug, Clone, PartialEq, Eq, Subcommand)]
pub enum SelectCommand {
    /// Add an entry to the Card Selection.
    Add(Target),
    /// Remove an entry from the Card Selection.
    Remove(Target),
    /// List the entries with their track counts and estimated sizes.
    List,
}

/// A Card Selection entry as typed: a kind, and a name or an id.
#[derive(Debug, Clone, PartialEq, Eq, Args)]
pub struct Target {
    /// collection, playlist, favorites, album or artist.
    #[arg(value_parser = parse_kind)]
    pub kind: SelectionKind,
    /// The collection, playlist, album or artist name (case-insensitive).
    #[arg(conflicts_with = "id")]
    pub name: Option<String>,
    /// Its id, instead of a name.
    #[arg(long)]
    pub id: Option<Uuid>,
}

impl Target {
    /// Favourites take neither a name nor an id; every other kind needs one.
    pub fn validate(&self) -> Result<(), String> {
        let named = self.name.is_some() || self.id.is_some();
        match (self.kind, named) {
            (SelectionKind::Favorites, true) => {
                Err("favorites takes no name or id: it is your own favourites".to_owned())
            }
            (SelectionKind::Favorites, false) | (_, true) => Ok(()),
            (kind, false) => Err(format!("{} needs a name or --id", kind_name(kind))),
        }
    }
}

/// The word for a kind, as typed and printed.
pub fn kind_name(kind: SelectionKind) -> &'static str {
    match kind {
        SelectionKind::Collection => "collection",
        SelectionKind::Playlist => "playlist",
        SelectionKind::Favorites => "favorites",
        SelectionKind::Album => "album",
        SelectionKind::Artist => "artist",
    }
}

fn parse_kind(s: &str) -> Result<SelectionKind, String> {
    match s.to_ascii_lowercase().as_str() {
        "collection" => Ok(SelectionKind::Collection),
        "playlist" => Ok(SelectionKind::Playlist),
        "favorites" | "favourites" => Ok(SelectionKind::Favorites),
        "album" => Ok(SelectionKind::Album),
        "artist" => Ok(SelectionKind::Artist),
        _ => Err("expected collection, playlist, favorites, album or artist".to_owned()),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, ValueEnum)]
pub enum ModelArg {
    /// Snowsky Echo Nano.
    #[value(name = "echo-nano")]
    EchoNano,
}

impl ModelArg {
    pub fn as_str(self) -> &'static str {
        match self {
            ModelArg::EchoNano => "echo-nano",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, ValueEnum)]
pub enum ProfileArg {
    /// MP3 at 320 kbps, fully tagged.
    #[value(name = "mp3-320")]
    Mp3_320,
    /// The original files, bit for bit.
    #[value(name = "original")]
    Original,
}

impl ProfileArg {
    pub fn as_str(self) -> &'static str {
        match self {
            ProfileArg::Mp3_320 => "mp3-320",
            ProfileArg::Original => "original",
        }
    }
}

impl std::fmt::Display for ProfileArg {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}
