//! The Card Listing, assembled from a Card Selection whose entries have
//! already been resolved to track ids. Pure: the queries happen before.

use std::collections::HashMap;

use chrono::Datelike;
use uuid::Uuid;

use crate::db::entities::Track;
use crate::dto::request::SelectionEntry;
use crate::dto::response::{CardListingResponse, ListedPlaylistResponse, ListedTrackResponse};
use crate::handlers::stream_handlers::{extension_for, tags_for};
use crate::repositories::track_repository::TrackTagContext;
use crate::transcoding::cache::TrackTags;
use crate::transcoding::version::{content_version, estimated_bytes};
use crate::transcoding::TranscodeProfile;

use super::{card_paths, playlist_file_names, PlayerModel, TrackPathInput};

/// A Card Selection entry after its query ran.
#[derive(Debug, Clone)]
pub enum ResolvedEntry {
    /// The entry no longer exists, or belongs to another Account.
    Missing(SelectionEntry),
    /// A collection, favourites, an album or an artist.
    Tracks(Vec<Uuid>),
    /// A playlist, its tracks in playlist order.
    Playlist {
        id: Uuid,
        name: String,
        track_ids: Vec<Uuid>,
    },
}

/// Builds the Card Listing for `entries`.
///
/// `tracks` holds every track an entry names, soft-deleted ones included:
/// those, and ids absent from `tracks`, are left out of the listing and of
/// every playlist. Each track appears once, in the order it is first named.
/// `contexts` must come from the calling Account, like the download will.
pub fn assemble_listing(
    instance_id: Uuid,
    profile: TranscodeProfile,
    model: PlayerModel,
    entries: &[ResolvedEntry],
    tracks: &HashMap<Uuid, Track>,
    contexts: &HashMap<Uuid, TrackTagContext>,
) -> CardListingResponse {
    let live = |id: &Uuid| tracks.get(id).filter(|t| t.deleted_at.is_none());

    // Listed tracks in first-named order, each with the entries naming it.
    let mut order: Vec<&Track> = Vec::new();
    let mut named_by: HashMap<Uuid, Vec<u32>> = HashMap::new();
    let mut missing_entries = Vec::new();
    let mut playlists: Vec<(Uuid, &str, Vec<Uuid>)> = Vec::new();
    for (index, entry) in entries.iter().enumerate() {
        let ids = match entry {
            ResolvedEntry::Missing(e) => {
                missing_entries.push(*e);
                continue;
            }
            ResolvedEntry::Tracks(ids) => ids,
            ResolvedEntry::Playlist {
                id,
                name,
                track_ids,
            } => {
                let kept = track_ids.iter().copied().filter(|t| live(t).is_some());
                playlists.push((*id, name, kept.collect()));
                track_ids
            }
        };
        for track in ids.iter().filter_map(live) {
            let by = named_by.entry(track.id).or_insert_with(|| {
                order.push(track);
                Vec::new()
            });
            if by.last() != Some(&(index as u32)) {
                by.push(index as u32);
            }
        }
    }

    let no_context = TrackTagContext::default();
    let tagged: Vec<(&Track, TrackTags)> = order
        .into_iter()
        .map(|t| (t, tags_for(t, contexts.get(&t.id).unwrap_or(&no_context))))
        .collect();

    let rules = model.path_rules();
    let path_inputs: Vec<TrackPathInput> = tagged
        .iter()
        .map(|(t, tags)| TrackPathInput {
            track_id: t.id,
            album_artist: tags.album_artist.clone(),
            artist: tags.artist.clone(),
            album: tags.album.clone(),
            year: t.date.map(|d| d.year()),
            disc_number: t.disc,
            track_number: t.track_no,
            title: tags.title.clone(),
            extension: extension_for(profile, &t.file_path).to_string(),
        })
        .collect();
    let mut paths = card_paths(&path_inputs, &rules);

    let names: Vec<(Uuid, &str)> = playlists.iter().map(|(id, n, _)| (*id, *n)).collect();
    let mut file_names = playlist_file_names(&names, &rules, PLAYLIST_EXTENSION_ROOM);
    let suffix = format!(".{PLAYLIST_EXTENSION_ROOM}");

    CardListingResponse {
        instance_id,
        profile,
        tracks: tagged
            .into_iter()
            .map(|(t, tags)| ListedTrackResponse {
                track_id: t.id,
                path: paths.remove(&t.id).unwrap_or_default(),
                artist: tags.artist.clone(),
                title: t.title.clone(),
                version: content_version(t, &tags, profile, t.file_size_bytes.unwrap_or(0) as u64),
                duration_ms: u64::try_from(t.duration_ms).unwrap_or(0),
                estimated_bytes: estimated_bytes(t, profile),
                entries: named_by.remove(&t.id).unwrap_or_default(),
            })
            .collect(),
        playlists: playlists
            .into_iter()
            .map(|(id, name, track_ids)| {
                let file = file_names.remove(&id).unwrap_or_default();
                ListedPlaylistResponse {
                    playlist_id: id,
                    name: name.to_string(),
                    file_name: file
                        .strip_suffix(&suffix)
                        .map(str::to_string)
                        .unwrap_or(file),
                    track_ids,
                }
            })
            .collect(),
        missing_entries,
    }
}

/// Playlist file names are sent as stems: the Player model's playlist style
/// adds the extension. Names are capped with room for the longest extension a
/// style uses, then that extension is taken off again.
const PLAYLIST_EXTENSION_ROOM: &str = "m3u8";

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dto::request::SelectionKind;
    use chrono::{NaiveDate, Utc};

    fn id(n: u128) -> Uuid {
        Uuid::from_u128(n)
    }

    fn track(n: u128, title: &str, track_no: i32) -> Track {
        let now = Utc::now();
        Track {
            id: id(n),
            audio_hash: vec![0xab; 32],
            album_id: None,
            file_path: "/music/a/song.flac".into(),
            title: title.into(),
            sort_title: title.to_lowercase(),
            artist_id: None,
            disc: Some(1),
            track_no: Some(track_no),
            date: NaiveDate::from_ymd_opt(2001, 5, 1),
            composer: None,
            comment: None,
            original_title: None,
            original_artist: None,
            original_album: None,
            format: "flac".into(),
            codec: "flac".into(),
            duration_ms: 1_000,
            bitrate: Some(900_000),
            sample_rate: None,
            channels: None,
            file_size_bytes: Some(6_750_000),
            file_modified_at: None,
            replaygain_track_gain: None,
            replaygain_track_peak: None,
            metadata_modified_at: None,
            deleted_at: None,
            locked_at: None,
            approved: true,
            mb_lookup_status: None,
            mb_lookup_attempted_at: None,
            created_at: now,
            updated_at: now,
        }
    }

    fn context() -> TrackTagContext {
        TrackTagContext {
            artist_name: Some("Artist".into()),
            album_title: Some("Album".into()),
            album_artist_name: Some("Album Artist".into()),
            genre: None,
            cover_path: None,
        }
    }

    fn library(tracks: Vec<Track>) -> (HashMap<Uuid, Track>, HashMap<Uuid, TrackTagContext>) {
        let contexts = tracks.iter().map(|t| (t.id, context())).collect();
        (tracks.into_iter().map(|t| (t.id, t)).collect(), contexts)
    }

    fn listing(
        profile: TranscodeProfile,
        entries: &[ResolvedEntry],
        tracks: Vec<Track>,
    ) -> CardListingResponse {
        let (tracks, contexts) = library(tracks);
        assemble_listing(
            id(999),
            profile,
            PlayerModel::EchoNano,
            entries,
            &tracks,
            &contexts,
        )
    }

    fn track_ids(listing: &CardListingResponse) -> Vec<Uuid> {
        listing.tracks.iter().map(|t| t.track_id).collect()
    }

    #[test]
    fn a_track_named_by_several_entries_is_listed_once() {
        let entries = [
            ResolvedEntry::Tracks(vec![id(1), id(2)]),
            ResolvedEntry::Playlist {
                id: id(50),
                name: "Mix".into(),
                track_ids: vec![id(2), id(3)],
            },
            ResolvedEntry::Tracks(vec![id(1)]),
        ];

        let l = listing(
            TranscodeProfile::Mp3_320,
            &entries,
            vec![track(1, "A", 1), track(2, "B", 2), track(3, "C", 3)],
        );

        assert_eq!(track_ids(&l), vec![id(1), id(2), id(3)]);
    }

    #[test]
    fn missing_entries_are_reported_and_the_rest_still_listed() {
        let gone = SelectionEntry {
            kind: SelectionKind::Playlist,
            id: Some(id(77)),
        };
        let entries = [
            ResolvedEntry::Missing(gone),
            ResolvedEntry::Tracks(vec![id(1)]),
        ];

        let l = listing(TranscodeProfile::Mp3_320, &entries, vec![track(1, "A", 1)]);

        assert_eq!(l.missing_entries, vec![gone]);
        assert_eq!(track_ids(&l), vec![id(1)]);
    }

    #[test]
    fn soft_deleted_and_unknown_tracks_are_left_out_of_tracks_and_playlists() {
        let mut deleted = track(2, "B", 2);
        deleted.deleted_at = Some(Utc::now());
        let entries = [ResolvedEntry::Playlist {
            id: id(50),
            name: "Mix".into(),
            track_ids: vec![id(3), id(2), id(404), id(1)],
        }];

        let l = listing(
            TranscodeProfile::Mp3_320,
            &entries,
            vec![track(1, "A", 1), deleted, track(3, "C", 3)],
        );

        // A playlist's tracks are listed though no album of theirs is selected.
        assert_eq!(track_ids(&l), vec![id(3), id(1)]);
        assert_eq!(l.playlists[0].track_ids, vec![id(3), id(1)]);
    }

    #[test]
    fn an_mp3_track_gets_its_card_path_tags_and_estimated_size() {
        let entries = [ResolvedEntry::Tracks(vec![id(1)])];

        let l = listing(TranscodeProfile::Mp3_320, &entries, vec![track(1, "A", 4)]);

        let t = &l.tracks[0];
        assert_eq!(t.path, "Music/Album Artist/Album (2001)/01-04 - A.mp3");
        assert_eq!(t.artist.as_deref(), Some("Artist"));
        assert_eq!(t.title, "A");
        assert_eq!(t.duration_ms, 1_000);
        // 1 s at 320 kbit/s, plus the 256 KiB tag and cover allowance.
        assert_eq!(t.estimated_bytes, 40_000 + 262_144);
        assert_eq!(l.profile, TranscodeProfile::Mp3_320);
        assert_eq!(l.instance_id, id(999));
    }

    #[test]
    fn an_original_track_keeps_its_source_extension_size_and_passthrough_version() {
        let entries = [ResolvedEntry::Tracks(vec![id(1)])];

        let l = listing(TranscodeProfile::Original, &entries, vec![track(1, "A", 4)]);

        let t = &l.tracks[0];
        assert_eq!(t.path, "Music/Album Artist/Album (2001)/01-04 - A.flac");
        assert_eq!(t.version, "abababababababab");
        assert_eq!(t.estimated_bytes, 6_750_000);
    }

    #[test]
    fn the_version_changes_with_the_tags_the_file_carries() {
        let entries = [ResolvedEntry::Tracks(vec![id(1)])];
        let before = listing(TranscodeProfile::Mp3_320, &entries, vec![track(1, "A", 4)]);
        let after = listing(TranscodeProfile::Mp3_320, &entries, vec![track(1, "A2", 4)]);

        assert_ne!(before.tracks[0].version, after.tracks[0].version);
    }

    #[test]
    fn colliding_paths_across_the_listing_are_made_distinct() {
        let entries = [ResolvedEntry::Tracks(vec![id(1), id(2)])];

        let l = listing(
            TranscodeProfile::Mp3_320,
            &entries,
            vec![track(1, "Same", 1), track(2, "same", 1)],
        );

        assert_ne!(
            l.tracks[0].path.to_lowercase(),
            l.tracks[1].path.to_lowercase()
        );
    }

    #[test]
    fn a_playlist_file_name_is_a_cleaned_stem_without_extension() {
        let entries = [ResolvedEntry::Playlist {
            id: id(50),
            name: "Road/Trip: 2024?".into(),
            track_ids: vec![],
        }];

        let l = listing(TranscodeProfile::Mp3_320, &entries, vec![]);

        assert_eq!(l.playlists[0].file_name, "Road Trip 2024");
        assert_eq!(l.playlists[0].name, "Road/Trip: 2024?");
    }

    #[test]
    fn each_track_names_the_selection_entries_that_resolved_it() {
        let entries = [
            ResolvedEntry::Tracks(vec![id(1), id(1)]),
            ResolvedEntry::Missing(SelectionEntry {
                kind: SelectionKind::Album,
                id: Some(id(70)),
            }),
            ResolvedEntry::Playlist {
                id: id(50),
                name: "Mix".into(),
                track_ids: vec![id(2), id(1)],
            },
        ];

        let l = listing(
            TranscodeProfile::Mp3_320,
            &entries,
            vec![track(1, "A", 1), track(2, "B", 2)],
        );

        assert_eq!(l.tracks[0].entries, vec![0, 2]);
        assert_eq!(l.tracks[1].entries, vec![2]);
    }
}
