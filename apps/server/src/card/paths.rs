use std::collections::HashMap;

use uuid::Uuid;

use super::PathRules;

/// The tag context a track's card path is built from. It is the same context
/// the encoder writes into the file's tags.
#[derive(Debug, Clone, Default)]
pub struct TrackPathInput {
    pub track_id: Uuid,
    pub album_artist: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub year: Option<i32>,
    pub disc_number: Option<i32>,
    pub track_number: Option<i32>,
    pub title: Option<String>,
    /// File extension without the dot, from the profile (or the source file
    /// for `Original`).
    pub extension: String,
}

/// Card paths for a whole listing, keyed by track id.
///
/// Paths are compared case-insensitively, because exFAT and FAT32 are. Folder
/// names that differ only by case take one spelling, and file names that
/// still collide get a ` ~<track id prefix>` suffix: every track but the one
/// with the lowest id. The result depends only on the set of tracks, not on
/// their order, so a re-sync never flip-flops.
pub fn card_paths(tracks: &[TrackPathInput], rules: &PathRules) -> HashMap<Uuid, String> {
    let mut sorted: Vec<&TrackPathInput> = tracks.iter().collect();
    sorted.sort_by_key(|t| t.track_id);
    sorted.dedup_by_key(|t| t.track_id);

    let mut folders: HashMap<String, String> = HashMap::new();
    let built: Vec<(Uuid, CardPath)> = sorted
        .into_iter()
        .map(|t| {
            let mut path = CardPath::new(t, rules);
            path.dir = canonical_dir(&path.dir, &mut folders);
            path.file_budget = rules
                .max_component_bytes
                .min(rules.max_path_bytes.saturating_sub(path.dir.len()));
            (t.track_id, path)
        })
        .collect();

    resolve_collisions(built.iter().map(|(id, p)| (*id, p)), |p, suffix| {
        p.render(suffix)
    })
}

/// Rewrites each folder of `dir` to the first spelling seen for it,
/// case-insensitively.
fn canonical_dir(dir: &str, folders: &mut HashMap<String, String>) -> String {
    let mut canonical = String::new();
    for segment in dir.split_terminator('/') {
        let key = format!("{}{}", canonical.to_lowercase(), segment.to_lowercase());
        let spelling = folders.entry(key).or_insert_with(|| segment.to_string());
        canonical.push_str(spelling);
        canonical.push('/');
    }
    canonical
}

/// Gives every item a distinct name, compared case-insensitively. Items come
/// in a fixed order (by id); the first to want a name keeps it bare, and the
/// rest take a suffix from a growing prefix of their id until it is free.
fn resolve_collisions<'a, T: 'a>(
    items: impl Iterator<Item = (Uuid, &'a T)> + Clone,
    render: impl Fn(&T, &str) -> String,
) -> HashMap<Uuid, String> {
    let mut taken: HashMap<String, Uuid> = HashMap::new();
    for (id, item) in items.clone() {
        taken.entry(render(item, "").to_lowercase()).or_insert(id);
    }
    let mut out = HashMap::new();
    for (id, item) in items {
        let bare = render(item, "");
        if taken.get(&bare.to_lowercase()) == Some(&id) {
            out.insert(id, bare);
            continue;
        }
        let hex = id.simple().to_string();
        let name = [8, 12, 16]
            .iter()
            .map(|&n| render(item, &format!(" ~{}", &hex[..n])))
            .find(|name| !taken.contains_key(&name.to_lowercase()))
            .unwrap_or_else(|| render(item, &format!(" ~{hex}")));
        taken.insert(name.to_lowercase(), id);
        out.insert(id, name);
    }
    out
}

/// Shortest a folder name is cut to when the whole path is over its cap.
const MIN_FOLDER_BYTES: usize = 8;
/// Title bytes a file name keeps before folders are cut to make room.
const MIN_TITLE_BYTES: usize = 16;

/// A track's card path, split so a collision suffix can still be fitted in
/// the file name's byte budget.
struct CardPath {
    /// `Music/<Album Artist>/<Album (Year)>/`
    dir: String,
    /// `DD-TT - `
    prefix: String,
    title: String,
    ext: String,
    /// Bytes the whole file name may take.
    file_budget: usize,
}

impl CardPath {
    fn new(t: &TrackPathInput, rules: &PathRules) -> Self {
        let cap = rules.max_component_bytes;
        let artist = tag(&t.album_artist)
            .or_else(|| tag(&t.artist))
            .unwrap_or_else(|| "Unknown Artist".into());
        let album = tag(&t.album).unwrap_or_else(|| "Unknown Album".into());
        let year = t.year.map(|y| format!(" ({y})")).unwrap_or_default();
        let album_folder =
            |budget: usize| format!("{}{year}", cut(&album, budget.saturating_sub(year.len())));
        let title = tag(&t.title).unwrap_or_else(|| "Untitled".into());
        let prefix = format!(
            "{:02}-{:02} - ",
            t.disc_number.unwrap_or(1),
            t.track_number.unwrap_or(0)
        );
        let ext = t.extension.clone();

        let min_file = prefix.len() + title.len().min(MIN_TITLE_BYTES) + 1 + ext.len();
        let dir_len =
            |artist: &str, album: &str| rules.music_root.len() + artist.len() + album.len() + 3;
        let mut artist = cut(&artist, cap);
        let mut album = album_folder(cap);
        // Over the total cap: shorten the album folder first, then the artist.
        let over = |artist: &str, album: &str| {
            (dir_len(artist, album) + min_file).saturating_sub(rules.max_path_bytes)
        };
        let o = over(&artist, &album);
        if o > 0 {
            album = album_folder(album.len().saturating_sub(o).max(MIN_FOLDER_BYTES));
        }
        let o = over(&artist, &album);
        if o > 0 {
            artist = cut(
                &artist,
                artist.len().saturating_sub(o).max(MIN_FOLDER_BYTES),
            );
        }

        let dir = format!("{}/{artist}/{album}/", rules.music_root);
        let file_budget = cap.min(rules.max_path_bytes.saturating_sub(dir.len()));
        Self {
            dir,
            prefix,
            title,
            ext,
            file_budget,
        }
    }

    /// The path, with `suffix` (empty, or ` ~<id>` for a collision) after the
    /// title, which is cut to make room for it.
    fn render(&self, suffix: &str) -> String {
        let file = file_name(
            &self.prefix,
            &self.title,
            suffix,
            &self.ext,
            self.file_budget,
        );
        format!("{}{file}", self.dir)
    }
}

/// `<prefix><stem><suffix>.<ext>`, with the stem cut so the whole name fits
/// `budget` bytes.
fn file_name(prefix: &str, stem: &str, suffix: &str, ext: &str, budget: usize) -> String {
    let room = budget.saturating_sub(prefix.len() + suffix.len() + 1 + ext.len());
    format!("{prefix}{}{suffix}.{ext}", cut(stem, room))
}

/// Cuts a name to at most `max_bytes` bytes on a character boundary, and
/// makes the result valid again (a cut can expose a trailing space or dot).
fn cut(name: &str, max_bytes: usize) -> String {
    if name.len() <= max_bytes {
        return name.to_string();
    }
    let mut end = max_bytes;
    while !name.is_char_boundary(end) {
        end -= 1;
    }
    finish(&name[..end])
}

/// File names for a listing's playlists, keyed by playlist id: each name
/// cleaned like a track path, capped, and made unique the same way.
/// Playlists sit together in one folder, so only the file name is returned;
/// where that folder is belongs to the Player model's playlist style.
pub fn playlist_file_names(
    playlists: &[(Uuid, &str)],
    rules: &PathRules,
    extension: &str,
) -> HashMap<Uuid, String> {
    let mut sorted: Vec<(Uuid, String)> = playlists
        .iter()
        .map(|(id, name)| {
            let name = tag(&Some((*name).to_string())).unwrap_or_else(|| "Playlist".into());
            (*id, name)
        })
        .collect();
    sorted.sort_by_key(|(id, _)| *id);
    sorted.dedup_by_key(|(id, _)| *id);

    let budget = rules.max_component_bytes;
    resolve_collisions(sorted.iter().map(|(id, n)| (*id, n)), |name, suffix| {
        file_name("", name, suffix, extension, budget)
    })
}

/// A tag cleaned into a valid name, or `None` if nothing usable is left.
fn tag(raw: &Option<String>) -> Option<String> {
    let name = finish(&clean(raw.as_deref()?));
    (!name.is_empty()).then_some(name)
}

/// Replaces what FAT32/exFAT refuse in a name (`<>:"/\\|?*` and control
/// characters) with spaces, and collapses runs of whitespace.
fn clean(raw: &str) -> String {
    let replaced: String = raw
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => ' ',
            c if c.is_control() => ' ',
            c => c,
        })
        .collect();
    replaced.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Names Windows (and so FAT tooling) reserves for devices, whatever the
/// extension: `CON`, `con.txt` and `Aux.Live` are all refused.
const RESERVED: [&str; 22] = [
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// Makes a cleaned name valid as a whole folder or file name: no trailing
/// dots or spaces, and no reserved device name.
fn finish(name: &str) -> String {
    let name = name.trim_end_matches(['.', ' ']);
    let stem_len = name.find('.').unwrap_or(name.len());
    if RESERVED
        .iter()
        .any(|r| r.eq_ignore_ascii_case(&name[..stem_len]))
    {
        format!("{}_{}", &name[..stem_len], &name[stem_len..])
    } else {
        name.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::card::PlayerModel;

    fn id(n: u128) -> Uuid {
        Uuid::from_u128(n)
    }

    fn track(n: u128) -> TrackPathInput {
        TrackPathInput {
            track_id: id(n),
            album_artist: Some("Massive Attack".into()),
            artist: Some("Massive Attack".into()),
            album: Some("Mezzanine".into()),
            year: Some(1998),
            disc_number: Some(1),
            track_number: Some(3),
            title: Some("Teardrop".into()),
            extension: "mp3".into(),
        }
    }

    fn path_of(t: TrackPathInput) -> String {
        let id = t.track_id;
        card_paths(&[t], &PlayerModel::EchoNano.path_rules())
            .remove(&id)
            .unwrap()
    }

    #[test]
    fn tagged_track_gets_album_artist_album_year_and_disc_track_title() {
        assert_eq!(
            path_of(track(1)),
            "Music/Massive Attack/Mezzanine (1998)/01-03 - Teardrop.mp3"
        );
    }

    #[test]
    fn forbidden_and_control_characters_become_spaces_and_collapse() {
        let mut t = track(1);
        t.album_artist = Some("AC/DC".into());
        t.album = Some("What?: <Live> \"at\" Home|*".into());
        t.title = Some("Tab\there\u{7}\\now".into());
        assert_eq!(
            path_of(t),
            "Music/AC DC/What Live at Home (1998)/01-03 - Tab here now.mp3"
        );
    }

    #[test]
    fn folder_names_lose_trailing_dots_and_spaces() {
        let mut t = track(1);
        t.album_artist = Some("R.E.M.".into());
        t.album = Some("Out of Time...".into());
        t.year = None;
        assert_eq!(path_of(t), "Music/R.E.M/Out of Time/01-03 - Teardrop.mp3");
    }

    #[test]
    fn reserved_device_names_are_escaped() {
        let mut t = track(1);
        t.album_artist = Some("con".into());
        t.album = Some("Aux.Live".into());
        t.year = None;
        assert_eq!(path_of(t), "Music/con_/Aux_.Live/01-03 - Teardrop.mp3");
    }

    #[test]
    fn missing_album_artist_falls_back_to_track_artist() {
        let mut t = track(1);
        t.album_artist = None;
        t.artist = Some("Portishead".into());
        assert_eq!(
            path_of(t),
            "Music/Portishead/Mezzanine (1998)/01-03 - Teardrop.mp3"
        );
    }

    #[test]
    fn untagged_track_gets_placeholder_names() {
        let t = TrackPathInput {
            track_id: id(1),
            extension: "mp3".into(),
            ..Default::default()
        };
        assert_eq!(
            path_of(t),
            "Music/Unknown Artist/Unknown Album/01-00 - Untitled.mp3"
        );
    }

    #[test]
    fn tags_that_clean_to_nothing_count_as_missing() {
        let mut t = track(1);
        t.album_artist = Some(" ?? ".into());
        t.artist = Some("...".into());
        t.album = Some("***".into());
        t.year = None;
        t.title = Some("".into());
        assert_eq!(
            path_of(t),
            "Music/Unknown Artist/Unknown Album/01-03 - Untitled.mp3"
        );
    }

    #[test]
    fn missing_album_keeps_the_year() {
        let mut t = track(1);
        t.album = None;
        assert_eq!(
            path_of(t),
            "Music/Massive Attack/Unknown Album (1998)/01-03 - Teardrop.mp3"
        );
    }

    #[test]
    fn non_ascii_names_are_kept() {
        let mut t = track(1);
        t.album_artist = Some("Björk".into());
        t.album = Some("Homogenic".into());
        t.year = Some(1997);
        t.title = Some("Jóga 夢".into());
        assert_eq!(
            path_of(t),
            "Music/Björk/Homogenic (1997)/01-03 - Jóga 夢.mp3"
        );
    }

    #[test]
    fn long_title_is_cut_on_a_character_boundary_keeping_the_extension() {
        let mut t = track(1);
        // 60 three-byte characters: 180 bytes, far over the 96-byte cap.
        t.title = Some("あ".repeat(60));
        let path = path_of(t);
        let file = path.rsplit('/').next().unwrap();
        // 8 bytes of "01-03 - ", 4 of ".mp3", leaving 84 bytes: 28 characters.
        assert_eq!(file, format!("01-03 - {}.mp3", "あ".repeat(28)));
    }

    #[test]
    fn long_album_is_cut_before_the_year_without_a_trailing_space() {
        let mut t = track(1);
        // "Word " is 5 bytes; the cut lands right after a space.
        t.album = Some("Word ".repeat(40));
        let path = path_of(t);
        let album = path.split('/').nth(2).unwrap();
        // 96 bytes minus 7 for " (1998)" leaves 89: seventeen full "Word "
        // (85 bytes), then "Word" whose trailing space is dropped.
        assert_eq!(album, format!("{}Word (1998)", "Word ".repeat(17)));
    }

    #[test]
    fn whole_path_is_capped_by_shortening_the_file_name_first() {
        let mut t = track(1);
        t.album_artist = Some("a".repeat(96));
        t.album = Some("b".repeat(200));
        t.year = None;
        t.title = Some("c".repeat(200));
        let path = path_of(t);
        // "Music/" + 96 + "/" + 96 + "/" is 200 bytes, leaving 40 of the 240
        // for the file: 8 of prefix, 4 of extension, 28 of title.
        assert_eq!(
            path,
            format!(
                "Music/{}/{}/01-03 - {}.mp3",
                "a".repeat(96),
                "b".repeat(96),
                "c".repeat(28)
            )
        );
    }

    #[test]
    fn a_tight_total_cap_shortens_album_then_artist_folders() {
        let rules = PathRules {
            music_root: "Music",
            max_component_bytes: 96,
            max_path_bytes: 100,
        };
        let mut t = track(1);
        t.album_artist = Some("a".repeat(96));
        t.album = Some("b".repeat(96));
        t.year = None;
        let path = card_paths(&[t], &rules).remove(&id(1)).unwrap();
        // The file keeps its 20 bytes; the album folder gives up all but 8,
        // and the artist folder the remaining 32.
        assert_eq!(
            path,
            format!(
                "Music/{}/{}/01-03 - Teardrop.mp3",
                "a".repeat(64),
                "b".repeat(8)
            )
        );
    }

    fn paths(tracks: &[TrackPathInput]) -> HashMap<Uuid, String> {
        card_paths(tracks, &PlayerModel::EchoNano.path_rules())
    }

    #[test]
    fn titles_differing_only_by_case_get_distinct_paths() {
        let a = TrackPathInput {
            title: Some("Intro".into()),
            ..track(0xaaaa_0000_0000_0000_0000_0000_0000_0001)
        };
        let b = TrackPathInput {
            title: Some("INTRO".into()),
            ..track(0xbbbb_0000_0000_0000_0000_0000_0000_0002)
        };
        let p = paths(&[a, b]);
        // The lowest track id keeps the plain name; the other gets a suffix
        // from its id.
        assert_eq!(
            p[&id(0xaaaa_0000_0000_0000_0000_0000_0000_0001)],
            "Music/Massive Attack/Mezzanine (1998)/01-03 - Intro.mp3"
        );
        assert_eq!(
            p[&id(0xbbbb_0000_0000_0000_0000_0000_0000_0002)],
            "Music/Massive Attack/Mezzanine (1998)/01-03 - INTRO ~bbbb0000.mp3"
        );
    }

    #[test]
    fn collisions_resolve_the_same_in_any_input_order() {
        let tracks: Vec<_> = (1..=4)
            .map(|n| TrackPathInput {
                title: Some(if n % 2 == 0 { "Same" } else { "same" }.into()),
                ..track(n << 96)
            })
            .collect();
        let forward = paths(&tracks);
        let mut reversed = tracks.clone();
        reversed.reverse();
        assert_eq!(forward, paths(&reversed));
        let distinct: std::collections::HashSet<_> =
            forward.values().map(|p| p.to_lowercase()).collect();
        assert_eq!(distinct.len(), 4);
    }

    #[test]
    fn folders_differing_only_by_case_share_one_spelling() {
        let a = TrackPathInput {
            album_artist: Some("Massive Attack".into()),
            track_number: Some(1),
            ..track(1)
        };
        let b = TrackPathInput {
            album_artist: Some("MASSIVE ATTACK".into()),
            track_number: Some(2),
            ..track(2)
        };
        let p = paths(&[b, a]);
        // On a case-insensitive card both are one folder; the listing names
        // it one way (the lowest track id's spelling), not two.
        assert_eq!(
            p[&id(2)],
            "Music/Massive Attack/Mezzanine (1998)/01-02 - Teardrop.mp3"
        );
    }

    fn playlist_names(playlists: &[(Uuid, &str)]) -> HashMap<Uuid, String> {
        playlist_file_names(playlists, &PlayerModel::EchoNano.path_rules(), "m3u")
    }

    #[test]
    fn playlist_names_are_cleaned_like_track_paths() {
        let p = playlist_names(&[
            (id(1), "Road/Trip: 2024?"),
            (id(2), "  "),
            (id(3), "nul"),
            (id(4), "Été…"),
        ]);
        assert_eq!(p[&id(1)], "Road Trip 2024.m3u");
        assert_eq!(p[&id(2)], "Playlist.m3u");
        assert_eq!(p[&id(3)], "nul_.m3u");
        assert_eq!(p[&id(4)], "Été….m3u");
    }

    #[test]
    fn long_playlist_names_are_capped() {
        let name = "x".repeat(300);
        let p = playlist_names(&[(id(1), &name)]);
        assert_eq!(p[&id(1)], format!("{}.m3u", "x".repeat(92)));
    }

    #[test]
    fn playlist_names_are_unique_case_insensitively_in_any_order() {
        let a = (id(0x1111 << 112), "Chill");
        let b = (id(0x2222 << 112), "chill");
        let c = (id(0x3333 << 112), "Chill?");
        let forward = playlist_names(&[a, b, c]);
        assert_eq!(forward, playlist_names(&[c, b, a]));
        assert_eq!(forward[&a.0], "Chill.m3u");
        assert_eq!(forward[&b.0], "chill ~22220000.m3u");
        assert_eq!(forward[&c.0], "Chill ~33330000.m3u");
    }

    #[test]
    fn collision_suffix_fits_inside_the_capped_file_name() {
        let long = "z".repeat(200);
        let a = TrackPathInput {
            title: Some(long.clone()),
            ..track(0xaaaa << 112)
        };
        let b = TrackPathInput {
            title: Some(long.to_uppercase()),
            ..track(0xbbbb << 112)
        };
        let p = paths(&[a, b]);
        let file = p[&id(0xbbbb << 112)]
            .rsplit('/')
            .next()
            .unwrap()
            .to_string();
        // 96 bytes: 8 of prefix, 74 of title, 10 of suffix, 4 of extension.
        assert_eq!(file, format!("01-03 - {} ~bbbb0000.mp3", "Z".repeat(74)));
    }
}
