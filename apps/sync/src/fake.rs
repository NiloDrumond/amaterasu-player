//! An in-memory [`ServerApi`] for tests: tracks are bytes plus a content
//! version, selection entries resolve to fixed track lists, and failures can
//! be injected per track or after a number of downloads.

use std::collections::{BTreeMap, BTreeSet};
use std::io::Write;
use std::sync::Mutex;

use uuid::Uuid;

use crate::api::{ApiError, ApiErrorKind, ListingRequest, ServerApi, ServerIdentity};
use crate::card::{Profile, SelectionEntry, SelectionKind};
use crate::listing::{CardListing, ListedPlaylist, ListedTrack};

/// The fake Server. Interior mutability, so a test can change the library
/// between syncs while holding a shared reference.
pub struct FakeServer {
    state: Mutex<State>,
    during_download: Option<Box<dyn Fn(Uuid) + Send + Sync>>,
}

struct State {
    identity: ServerIdentity,
    /// The `instanceId` the Card Listing answers with, when it is not the
    /// identity's.
    listed_as: Option<String>,
    tracks: BTreeMap<Uuid, FakeTrack>,
    entries: Vec<(SelectionEntry, Vec<Uuid>)>,
    playlists: BTreeMap<Uuid, (String, String)>,
    vanished: BTreeSet<Uuid>,
    transient: BTreeMap<Uuid, u32>,
    permanent: BTreeSet<Uuid>,
    fail_after: Option<usize>,
    started: usize,
    downloads: usize,
    bytes_served: u64,
}

struct FakeTrack {
    path: String,
    version: String,
    bytes: Vec<u8>,
    artist: Option<String>,
    title: Option<String>,
}

impl FakeServer {
    pub fn new(identity: ServerIdentity) -> Self {
        FakeServer {
            state: Mutex::new(State {
                identity,
                listed_as: None,
                tracks: BTreeMap::new(),
                entries: Vec::new(),
                playlists: BTreeMap::new(),
                vanished: BTreeSet::new(),
                transient: BTreeMap::new(),
                permanent: BTreeSet::new(),
                fail_after: None,
                started: 0,
                downloads: 0,
                bytes_served: 0,
            }),
            during_download: None,
        }
    }

    /// Call `hook` halfway through streaming each track (after half its
    /// bytes are written), to look at the Card mid-download.
    pub fn during_download(mut self, hook: impl Fn(Uuid) + Send + Sync + 'static) -> Self {
        self.during_download = Some(Box::new(hook));
        self
    }

    fn state(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap()
    }

    /// Answer the Card Listing as another Server (`instanceId`) than the
    /// identity the session holds.
    pub fn list_as(&self, instance_id: &str) {
        self.state().listed_as = Some(instance_id.to_owned());
    }

    /// Add or change a track. Its estimated size is its real size.
    pub fn put_track(&self, track_id: Uuid, path: &str, version: &str, bytes: Vec<u8>) {
        self.state().tracks.insert(
            track_id,
            FakeTrack {
                path: path.to_owned(),
                version: version.to_owned(),
                bytes,
                artist: None,
                title: None,
            },
        );
    }

    /// Give a track an artist and a title (listed for `#EXTINF` lines).
    pub fn tag_track(&self, track_id: Uuid, artist: &str, title: &str) {
        if let Some(t) = self.state().tracks.get_mut(&track_id) {
            t.artist = Some(artist.to_owned());
            t.title = Some(title.to_owned());
        }
    }

    /// Delete a track on the Server: it leaves every listing.
    pub fn remove_track(&self, track_id: Uuid) {
        self.state().tracks.remove(&track_id);
    }

    /// What a selection entry resolves to, in order. Entries never set here
    /// are reported as missing.
    pub fn select(&self, entry: SelectionEntry, track_ids: Vec<Uuid>) {
        let mut state = self.state();
        state.entries.retain(|(e, _)| *e != entry);
        state.entries.push((entry, track_ids));
    }

    /// Forget a selection entry (a deleted collection or playlist).
    pub fn unselect(&self, entry: &SelectionEntry) {
        self.state().entries.retain(|(e, _)| e != entry);
    }

    /// A playlist: listed for a `playlist` entry with this id, in the
    /// entry's track order (set it with [`FakeServer::select`]).
    pub fn put_playlist(&self, playlist_id: Uuid, name: &str, file_name: &str) {
        self.state()
            .playlists
            .insert(playlist_id, (name.to_owned(), file_name.to_owned()));
    }

    /// The track stays listed, but downloading it answers "not found".
    pub fn vanish(&self, track_id: Uuid) {
        self.state().vanished.insert(track_id);
    }

    /// The next `times` downloads of this track fail transiently.
    pub fn fail_transiently(&self, track_id: Uuid, times: u32) {
        self.state().transient.insert(track_id, times);
    }

    /// Every download of this track fails permanently, after streaming half
    /// its bytes.
    pub fn fail_permanently(&self, track_id: Uuid) {
        self.state().permanent.insert(track_id);
    }

    /// After `n` more downloads have started, every download fails
    /// transiently (the network went away). `None` restores it.
    pub fn fail_after(&self, n: Option<usize>) {
        let mut state = self.state();
        let started = state.started;
        state.fail_after = n.map(|n| started + n);
    }

    /// Successful downloads so far.
    pub fn downloads(&self) -> usize {
        self.state().downloads
    }

    /// Bytes of successful downloads so far.
    pub fn bytes_served(&self) -> u64 {
        self.state().bytes_served
    }
}

impl ServerApi for FakeServer {
    fn identity(&self) -> Result<ServerIdentity, ApiError> {
        Ok(self.state().identity.clone())
    }

    fn card_listing(&self, request: &ListingRequest) -> Result<CardListing, ApiError> {
        let state = self.state();
        let mut listing = CardListing {
            instance_id: state
                .listed_as
                .clone()
                .unwrap_or_else(|| state.identity.instance_id.clone()),
            profile: request.profile.to_string(),
            tracks: Vec::new(),
            playlists: Vec::new(),
            missing_entries: Vec::new(),
        };
        for (index, entry) in request.selection.iter().enumerate() {
            let Some((_, ids)) = state.entries.iter().find(|(e, _)| e == entry) else {
                listing.missing_entries.push(entry.clone());
                continue;
            };
            let ids: Vec<Uuid> = ids
                .iter()
                .copied()
                .filter(|id| state.tracks.contains_key(id))
                .collect();
            // Not de-duplicated on purpose: the engine must store overlap once.
            listing.tracks.extend(ids.iter().map(|id| {
                let t = &state.tracks[id];
                ListedTrack {
                    track_id: *id,
                    path: t.path.clone(),
                    version: t.version.clone(),
                    duration_ms: 200_000,
                    estimated_bytes: t.bytes.len() as u64,
                    artist: t.artist.clone(),
                    title: t.title.clone(),
                    entries: vec![index as u32],
                }
            }));
            if entry.kind == SelectionKind::Playlist {
                if let Some((name, file_name)) = entry.id.and_then(|id| state.playlists.get(&id)) {
                    listing.playlists.push(ListedPlaylist {
                        playlist_id: entry.id.unwrap_or_default(),
                        name: name.clone(),
                        file_name: file_name.clone(),
                        track_ids: ids,
                    });
                }
            }
        }
        Ok(listing)
    }

    fn download(
        &self,
        track_id: Uuid,
        _profile: Profile,
        out: &mut dyn Write,
    ) -> Result<(), ApiError> {
        let (bytes, permanent) = {
            let mut state = self.state();
            if state.fail_after.is_some_and(|n| state.started >= n) {
                return Err(ApiError::new(
                    ApiErrorKind::Transient,
                    "network unreachable",
                ));
            }
            state.started += 1;
            if let Some(left) = state.transient.get_mut(&track_id).filter(|n| **n > 0) {
                *left -= 1;
                return Err(ApiError::new(ApiErrorKind::Transient, "connection reset"));
            }
            if state.vanished.contains(&track_id) {
                return Err(ApiError::new(ApiErrorKind::NotFound, "track not found"));
            }
            let Some(track) = state.tracks.get(&track_id) else {
                return Err(ApiError::new(ApiErrorKind::NotFound, "track not found"));
            };
            (track.bytes.clone(), state.permanent.contains(&track_id))
        };

        let (first, second) = bytes.split_at(bytes.len() / 2);
        let io = |e: std::io::Error| ApiError::new(ApiErrorKind::Permanent, e.to_string());
        out.write_all(first).map_err(io)?;
        if let Some(hook) = &self.during_download {
            hook(track_id);
        }
        if permanent {
            return Err(ApiError::new(ApiErrorKind::Permanent, "transcode failed"));
        }
        out.write_all(second).map_err(io)?;

        let mut state = self.state();
        state.downloads += 1;
        state.bytes_served += bytes.len() as u64;
        Ok(())
    }
}
