//! The one table of Card Selection kinds: the word typed and printed for
//! each, and where the library names its items.

use crate::card::SelectionKind;

/// One row of [`KINDS`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct KindInfo {
    pub kind: SelectionKind,
    /// The word typed on the command line and printed.
    pub word: &'static str,
    /// Other spellings accepted when typed.
    pub aliases: &'static [&'static str],
    /// Where the library names this kind's items; `None` for favourites,
    /// which are the Account's own and have no name or id.
    pub lookup: Option<Lookup>,
}

/// How the library names a kind's items.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Lookup {
    /// `GET {items}/{id}` is one item.
    pub items: &'static str,
    pub search: Search,
}

/// How to find items by name.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Search {
    /// `GET {items}` lists them all, unfiltered: the tool matches names.
    ListAll,
    /// `GET {path}?q=&limit=` answers a page, `{"data": [...]}`.
    Page(&'static str),
    /// `GET {path}?q=&limit=` answers a plain list.
    List(&'static str),
}

pub const KINDS: [KindInfo; 5] = [
    KindInfo {
        kind: SelectionKind::Collection,
        word: "collection",
        aliases: &[],
        lookup: Some(Lookup {
            items: "/api/collections",
            search: Search::ListAll,
        }),
    },
    KindInfo {
        kind: SelectionKind::Playlist,
        word: "playlist",
        aliases: &[],
        lookup: Some(Lookup {
            items: "/api/playlists",
            search: Search::Page("/api/playlists"),
        }),
    },
    KindInfo {
        kind: SelectionKind::Favorites,
        word: "favourites",
        aliases: &["favorites"],
        lookup: None,
    },
    KindInfo {
        kind: SelectionKind::Album,
        word: "album",
        aliases: &[],
        lookup: Some(Lookup {
            items: "/api/albums",
            search: Search::List("/api/albums/search"),
        }),
    },
    KindInfo {
        kind: SelectionKind::Artist,
        word: "artist",
        aliases: &[],
        lookup: Some(Lookup {
            items: "/api/artists",
            search: Search::Page("/api/artists"),
        }),
    },
];

impl SelectionKind {
    /// This kind's row of [`KINDS`].
    pub fn info(self) -> &'static KindInfo {
        KINDS
            .iter()
            .find(|k| k.kind == self)
            .expect("every kind has a row")
    }

    /// The word for this kind, as typed and printed.
    pub fn word(self) -> &'static str {
        self.info().word
    }

    /// The kind a typed word means, any case, aliases included.
    pub fn from_word(word: &str) -> Option<SelectionKind> {
        let word = word.to_ascii_lowercase();
        KINDS
            .iter()
            .find(|k| k.word == word || k.aliases.contains(&word.as_str()))
            .map(|k| k.kind)
    }

    /// Every kind's word, for a help or error text: "a, b or c".
    pub fn words() -> String {
        let words: Vec<&str> = KINDS.iter().map(|k| k.word).collect();
        let (last, rest) = words.split_last().expect("there are kinds");
        format!("{} or {last}", rest.join(", "))
    }
}
