//! The M3U writer: renders a playlist file in the Player model's
//! [`PlaylistStyle`]. Pure: the engine decides which tracks to list and
//! writes the bytes.

use crate::model::{PlaylistStyle, RelativeBase};

/// One playlist line: a track on the Card.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct M3uEntry<'a> {
    /// Card-relative path, `/` separators.
    pub path: &'a str,
    pub duration_ms: u64,
    pub artist: Option<&'a str>,
    pub title: Option<&'a str>,
}

/// The bytes of the playlist file at `playlist_path` (Card-relative) listing
/// `entries` in order: optional BOM, `#EXTM3U`, then per entry
/// `#EXTINF:<seconds>,<artist> - <title>` and its path, `\n` line ends.
pub fn render(style: &PlaylistStyle, playlist_path: &str, entries: &[M3uEntry]) -> Vec<u8> {
    let mut out = String::new();
    if style.bom {
        out.push('\u{FEFF}');
    }
    out.push_str("#EXTM3U\n");
    let prefix = match style.relative_base {
        RelativeBase::CardRoot => String::new(),
        RelativeBase::PlaylistFolder => {
            let depth = playlist_path.split('/').filter(|c| !c.is_empty()).count();
            "../".repeat(depth.saturating_sub(1))
        }
    };
    for entry in entries {
        let seconds = (entry.duration_ms + 500) / 1000;
        out.push_str(&format!("#EXTINF:{seconds},{}\n", one_line(&label(entry))));
        out.push_str(&format!("{prefix}{}", entry.path).replace('/', &style.separator));
        out.push('\n');
    }
    out.into_bytes()
}

/// `<artist> - <title>`, or what there is of it, or the file name.
fn label(entry: &M3uEntry) -> String {
    match (nonempty(entry.artist), nonempty(entry.title)) {
        (Some(artist), Some(title)) => format!("{artist} - {title}"),
        (None, Some(title)) => title.to_owned(),
        _ => {
            let name = entry.path.rsplit('/').next().unwrap_or(entry.path);
            name.rsplit_once('.')
                .map_or(name, |(stem, _)| stem)
                .to_owned()
        }
    }
}

fn nonempty(s: Option<&str>) -> Option<&str> {
    s.map(str::trim).filter(|s| !s.is_empty())
}

fn one_line(s: &str) -> String {
    s.replace(['\r', '\n'], " ")
}
