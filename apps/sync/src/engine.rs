//! The sync engine: [`sync`] makes a [`Card`] match its Card Selection on a
//! Server, through the [`ServerApi`] seam.
//!
//! Order: check the binding, fetch the Card Listing and check the Server
//! that answered, clean up what an interrupted run left, plan, check the
//! budget, then execute: deletes, moves, adds and
//! replaces (concurrently), then playlists, saving the Card Manifest after
//! every file.

use std::collections::BTreeMap;
use std::fmt;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use uuid::Uuid;

use crate::api::{ApiError, ApiErrorKind, ListingRequest, ServerApi, ServerIdentity};
use crate::card::{
    staged_move_path, Card, CardManifest, ManifestPlaylist, ManifestTrack, SelectionEntry,
    STATE_DIR, TMP_DIR,
};
use crate::listing::{CardListing, ListedTrack};
use crate::m3u::{self, M3uEntry};
use crate::model::PlayerModel;
use crate::plan::{plan, Action, ObservedFiles, Overage, Plan, PlanInput};

/// How to run a sync.
#[derive(Clone)]
pub struct SyncOptions<'a> {
    /// Plan and report without changing the Card.
    pub dry_run: bool,
    /// Downloads in flight at once (at least 1).
    pub concurrency: usize,
    /// Download profile for this and later syncs, instead of the Card's.
    pub profile: Option<String>,
    /// Take over a Card bound to another Server or Account.
    pub adopt: bool,
    /// Tries per download when errors are transient (at least 1).
    pub attempts: u32,
    /// Pause between tries.
    pub retry_delay: Duration,
    /// Called as downloads progress, possibly from several threads.
    pub progress: Option<&'a (dyn Fn(&Progress) + Sync)>,
}

impl Default for SyncOptions<'_> {
    fn default() -> Self {
        SyncOptions {
            dry_run: false,
            concurrency: 2,
            profile: None,
            adopt: false,
            attempts: 3,
            retry_delay: Duration::from_secs(1),
            progress: None,
        }
    }
}

/// Download progress: files done of total, bytes, and time so far.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Progress {
    /// Adds and replaces finished (written, failed or skipped).
    pub done: usize,
    pub total: usize,
    pub bytes_written: u64,
    /// Estimated bytes of the adds and replaces, less those that failed or
    /// were skipped.
    pub bytes_total: u64,
    pub elapsed: Duration,
}

impl Progress {
    /// Time left at the rate so far, once anything was written.
    pub fn eta(&self) -> Option<Duration> {
        if self.bytes_written == 0 {
            return None;
        }
        let left = self.bytes_total.saturating_sub(self.bytes_written);
        Some(
            self.elapsed
                .mul_f64(left as f64 / self.bytes_written as f64),
        )
    }
}

/// What a sync did (or, for a dry run, would do).
#[derive(Debug, Clone)]
pub struct Report {
    pub dry_run: bool,
    /// The plan, including its budget. Every action, for a dry run to list.
    pub plan: Plan,
    /// The Card Listing the plan came from.
    pub listing: CardListing,
    pub added: usize,
    pub replaced: usize,
    pub moved: usize,
    pub deleted: usize,
    /// Tracks that could not be written, moved or deleted.
    pub failed: Vec<TrackIssue>,
    /// Listed tracks the Server could not serve (deleted, source gone).
    pub skipped: Vec<TrackIssue>,
    /// Selection entries that no longer exist on the Server.
    pub missing_entries: Vec<SelectionEntry>,
    pub bytes_written: u64,
    pub playlists_written: usize,
    pub playlists_deleted: usize,
    /// Playlist entries left out because their track is not on the Card.
    pub omitted: Vec<OmittedEntry>,
    /// Playlists that could not be written or deleted.
    pub failed_playlists: Vec<PlaylistIssue>,
    /// Listed playlists longer than the Player model's entry limit.
    pub long_playlists: Vec<LongPlaylist>,
}

impl Report {
    /// Whether anything failed: the command line exits non-zero.
    pub fn has_failures(&self) -> bool {
        !self.failed.is_empty() || !self.failed_playlists.is_empty()
    }
}

/// A playlist entry that was not written: its track is not on the Card
/// (it failed, was skipped, or is not listed). The next sync adds it back
/// once the track lands.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OmittedEntry {
    pub playlist_id: Uuid,
    /// Card-relative path of the playlist file.
    pub playlist_path: String,
    pub track_id: Uuid,
}

/// One playlist the sync could not handle, and why.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlaylistIssue {
    pub playlist_id: Uuid,
    pub path: String,
    pub reason: String,
}

/// A playlist with more entries than the player reads: it gets cut off on
/// the device.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LongPlaylist {
    pub playlist_id: Uuid,
    pub name: String,
    pub entries: usize,
    pub limit: u32,
}

/// One track the sync could not handle, and why.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrackIssue {
    pub track_id: Uuid,
    pub path: String,
    pub reason: String,
}

/// Why a sync did not run (or stopped).
#[derive(Debug)]
pub enum SyncError {
    /// The directory has no Card binding: run `init` first.
    NotACard(PathBuf),
    /// The Card belongs to another Server or Account; `adopt` overrides.
    ForeignCard {
        card: ServerIdentity,
        server: ServerIdentity,
    },
    UnknownModel(String),
    /// Over the track limit or the free space: nothing was written.
    OverBudget(Overage),
    /// A Server call failed (including an expired session, kind
    /// `Unauthorized`, which stops the sync mid-way).
    Api(ApiError),
    Io(io::Error),
}

impl fmt::Display for SyncError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SyncError::NotACard(root) => write!(f, "{} is not a Card yet", root.display()),
            SyncError::ForeignCard { card, server } => write!(
                f,
                "this Card belongs to Server {} / Account {}, not {} / {}",
                card.instance_id, card.account_id, server.instance_id, server.account_id
            ),
            SyncError::UnknownModel(name) => write!(f, "unknown Player model {name:?}"),
            SyncError::OverBudget(overage) => write!(f, "{overage}"),
            SyncError::Api(e) => write!(f, "{e}"),
            SyncError::Io(e) => write!(f, "{e}"),
        }
    }
}

impl std::error::Error for SyncError {}

impl From<io::Error> for SyncError {
    fn from(e: io::Error) -> Self {
        SyncError::Io(e)
    }
}

impl From<ApiError> for SyncError {
    fn from(e: ApiError) -> Self {
        SyncError::Api(e)
    }
}

/// Sync `card` against `api`.
pub fn sync(api: &dyn ServerApi, card: &Card, options: &SyncOptions) -> Result<Report, SyncError> {
    let mut binding = card
        .binding()?
        .ok_or_else(|| SyncError::NotACard(card.root().to_owned()))?;
    let bound = ServerIdentity {
        instance_id: binding.instance_id.clone(),
        account_id: binding.account_id,
    };
    let server = api.identity()?;
    if server != bound && !options.adopt {
        return Err(SyncError::ForeignCard {
            card: bound,
            server,
        });
    }
    let model = binding
        .player_model()
        .ok_or_else(|| SyncError::UnknownModel(binding.model.clone()))?;
    let profile = options
        .profile
        .clone()
        .unwrap_or_else(|| binding.profile.clone());

    let listing = api.card_listing(&ListingRequest {
        profile: profile.clone(),
        model: model.name.clone(),
        selection: card.selection()?.entries,
    })?;
    // The Server that answered, which is not always the one the session was
    // made on (the address may now reach another installation).
    let server = ServerIdentity {
        instance_id: listing.instance_id.clone(),
        account_id: server.account_id,
    };
    if server != bound && !options.adopt {
        return Err(SyncError::ForeignCard {
            card: bound,
            server,
        });
    }

    let mut manifest = card.manifest()?;
    let adopted = adopt_staged_moves(card, &mut manifest);
    if !options.dry_run {
        if adopted {
            card.write_manifest(&manifest)?;
        }
        clean_tmp(card, &manifest)?;
    }

    let observed: ObservedFiles = manifest
        .tracks
        .iter()
        .map(|t| &t.path)
        .chain(manifest.playlists.iter().map(|p| &p.path))
        .filter_map(|path| card.file_size(path).map(|size| (path.clone(), size)))
        .collect();
    let plan = plan(&PlanInput {
        listing: &listing,
        manifest: &manifest,
        observed: &observed,
        model: &model,
        free_space: card.free_space()?,
    });

    let long_playlists = model
        .playlist_style
        .entry_limit
        .map(|limit| {
            listing
                .playlists
                .iter()
                .filter(|p| p.track_ids.len() > limit as usize)
                .map(|p| LongPlaylist {
                    playlist_id: p.playlist_id,
                    name: p.name.clone(),
                    entries: p.track_ids.len(),
                    limit,
                })
                .collect()
        })
        .unwrap_or_default();
    let report = Report {
        dry_run: options.dry_run,
        playlists_written: 0,
        playlists_deleted: 0,
        omitted: Vec::new(),
        failed_playlists: Vec::new(),
        long_playlists,
        missing_entries: listing.missing_entries.clone(),
        plan,
        listing,
        added: 0,
        replaced: 0,
        moved: 0,
        deleted: 0,
        failed: Vec::new(),
        skipped: Vec::new(),
        bytes_written: 0,
    };
    if options.dry_run {
        return Ok(report);
    }
    report.plan.budget.check().map_err(SyncError::OverBudget)?;

    if server != bound || binding.profile != profile {
        binding.instance_id = server.instance_id;
        binding.account_id = server.account_id;
        binding.profile = profile.clone();
        card.write_binding(&binding)?;
    }

    let exec = Executor {
        api,
        card,
        profile: &profile,
        model: &model,
        options,
        manifest: Mutex::new(manifest),
        report: Mutex::new(report),
        stop: Mutex::new(None),
    };
    exec.run()?;
    let report = exec.report.into_inner().unwrap();
    Ok(report)
}

/// A run cut between the two phases of its moves leaves files staged in
/// `.amaterasu/tmp/` while the manifest still names their old, now empty,
/// paths. Point those entries at the staged files, so the plan moves them
/// on instead of downloading them again. Returns whether anything changed.
fn adopt_staged_moves(card: &Card, manifest: &mut CardManifest) -> bool {
    let mut changed = false;
    for track in &mut manifest.tracks {
        let staged = staged_move_path(track.track_id);
        if track.path != staged
            && card.file_size(&track.path).is_none()
            && card.file_size(&staged).is_some()
        {
            track.path = staged;
            changed = true;
        }
    }
    changed
}

/// Remove what an interrupted run left in `.amaterasu/tmp/`: partial
/// downloads, and staged moves the manifest does not hold.
fn clean_tmp(card: &Card, manifest: &CardManifest) -> io::Result<()> {
    let tmp = card.root().join(TMP_DIR);
    fs::create_dir_all(&tmp)?;
    for entry in fs::read_dir(&tmp)? {
        let path = entry?.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let held = manifest
            .tracks
            .iter()
            .any(|t| t.path == format!("{TMP_DIR}/{name}"));
        let leftover = name.ends_with(".part") || name.ends_with(".move");
        if path.is_file() && leftover && !held {
            fs::remove_file(path)?;
        }
    }
    Ok(())
}

struct Executor<'a> {
    api: &'a dyn ServerApi,
    card: &'a Card,
    profile: &'a str,
    model: &'a PlayerModel,
    options: &'a SyncOptions<'a>,
    manifest: Mutex<CardManifest>,
    report: Mutex<Report>,
    /// Set when the sync must stop (an expired session, an unwritable
    /// manifest); remaining actions are not attempted.
    stop: Mutex<Option<SyncError>>,
}

/// A download that did not land.
enum Outcome {
    Failed(String),
    Missing(String),
    Stop(SyncError),
}

impl Executor<'_> {
    fn run(&self) -> Result<(), SyncError> {
        let actions = self.report.lock().unwrap().plan.actions.clone();
        let mut moves = Vec::new();
        let mut writes = Vec::new();
        let mut playlists = Vec::new();
        for action in &actions {
            match action {
                Action::Delete { track_id, path } => self.delete(*track_id, path),
                Action::Move { track_id, from, to } => moves.push((*track_id, from, to)),
                Action::Add { .. } | Action::Replace { .. } => writes.push(action),
                Action::WritePlaylist { .. } | Action::DeletePlaylist { .. } => {
                    playlists.push(action)
                }
            }
            if self.stopped() {
                break;
            }
        }
        if !self.stopped() {
            self.moves(&moves);
        }
        if !self.stopped() {
            self.writes(&writes);
        }
        // Last, so a playlist never points at a file that is not there yet.
        for action in playlists {
            if self.stopped() {
                break;
            }
            match action {
                Action::DeletePlaylist { playlist_id, path } => {
                    self.delete_playlist(*playlist_id, path)
                }
                Action::WritePlaylist {
                    playlist_id,
                    path,
                    track_ids,
                } => self.write_playlist(*playlist_id, path, track_ids),
                _ => {}
            }
        }
        match self.stop.lock().unwrap().take() {
            Some(e) => Err(e),
            None => Ok(()),
        }
    }

    fn stopped(&self) -> bool {
        self.stop.lock().unwrap().is_some()
    }

    fn halt(&self, e: SyncError) {
        self.stop.lock().unwrap().get_or_insert(e);
    }

    fn fail(&self, track_id: Uuid, path: &str, reason: impl fmt::Display) {
        self.report.lock().unwrap().failed.push(TrackIssue {
            track_id,
            path: path.to_owned(),
            reason: reason.to_string(),
        });
    }

    /// Change the manifest and save it at once.
    fn record(&self, change: impl FnOnce(&mut CardManifest)) {
        let mut manifest = self.manifest.lock().unwrap();
        change(&mut manifest);
        if let Err(e) = self.card.write_manifest(&manifest) {
            self.halt(SyncError::Io(e));
        }
    }

    /// Whether another manifest entry than `track_id`'s names `path`.
    fn claimed_by_other(&self, path: &str, track_id: Uuid) -> bool {
        let manifest = self.manifest.lock().unwrap();
        manifest
            .tracks
            .iter()
            .any(|t| t.path == path && t.track_id != track_id)
            || manifest.playlists.iter().any(|p| p.path == path)
    }

    /// The tool may write at `path` for `track_id` only if nothing is there
    /// or what is there is that track's own file.
    fn may_write(&self, path: &str, track_id: Uuid) -> Result<PathBuf, String> {
        let target = self.card.path(path).map_err(|e| e.to_string())?;
        let own = self
            .manifest
            .lock()
            .unwrap()
            .tracks
            .iter()
            .any(|t| t.path == path && t.track_id == track_id);
        if !own && fs::symlink_metadata(&target).is_ok() {
            return Err(format!(
                "{path} already holds a file the tool did not write"
            ));
        }
        Ok(target)
    }

    fn delete(&self, track_id: Uuid, path: &str) {
        if !self.claimed_by_other(path, track_id) {
            if let Err(e) = remove_file(self.card, path) {
                return self.fail(track_id, path, e);
            }
        }
        self.record(|m| m.tracks.retain(|t| t.track_id != track_id));
        self.report.lock().unwrap().deleted += 1;
    }

    /// Two phases, so tracks can swap paths: every source goes to its
    /// [`staged_move_path`] first, then each lands at its new path. A run cut
    /// short in between leaves the staged files for the next run, which
    /// adopts them ([`adopt_staged_moves`]) and moves them on.
    fn moves(&self, moves: &[(Uuid, &String, &String)]) {
        let mut staged = Vec::new();
        for &(track_id, from, to) in moves {
            let tmp = match self.card.path(&staged_move_path(track_id)) {
                Ok(tmp) => tmp,
                Err(e) => {
                    self.fail(track_id, from, e);
                    continue;
                }
            };
            match self.card.path(from).and_then(|src| fs::rename(src, &tmp)) {
                Ok(()) => staged.push((track_id, from, to, tmp)),
                Err(e) => self.fail(track_id, from, e),
            }
        }
        for (track_id, from, to, tmp) in staged {
            let landed = self
                .may_write(to, track_id)
                .and_then(|target| place(&tmp, &target).map_err(|e| e.to_string()));
            if let Err(e) = landed {
                // Put it back where the manifest still says it is.
                let _ = self.card.path(from).and_then(|src| fs::rename(&tmp, src));
                self.fail(track_id, to, e);
                continue;
            }
            let _ = prune_empty_parents(self.card, from);
            self.record(|m| {
                if let Some(t) = m.tracks.iter_mut().find(|t| t.track_id == track_id) {
                    t.path = to.clone();
                }
            });
            self.report.lock().unwrap().moved += 1;
        }
    }

    fn writes(&self, writes: &[&Action]) {
        let total = writes.len();
        let bytes_total = writes
            .iter()
            .map(|a| match a {
                Action::Add {
                    estimated_bytes, ..
                }
                | Action::Replace {
                    estimated_bytes, ..
                } => *estimated_bytes,
                _ => 0,
            })
            .sum();
        let progress = ProgressState {
            started: Instant::now(),
            done: AtomicUsize::new(0),
            bytes: AtomicU64::new(0),
            total,
            bytes_total: AtomicU64::new(bytes_total),
            callback: self.options.progress,
        };
        let next = AtomicUsize::new(0);
        let workers = self.options.concurrency.clamp(1, total.max(1));
        let stop = AtomicBool::new(false);
        std::thread::scope(|scope| {
            for _ in 0..workers {
                scope.spawn(|| loop {
                    if stop.load(Ordering::SeqCst) || self.stopped() {
                        stop.store(true, Ordering::SeqCst);
                        break;
                    }
                    let Some(action) = writes.get(next.fetch_add(1, Ordering::SeqCst)) else {
                        break;
                    };
                    self.write(action, &progress);
                    progress.done.fetch_add(1, Ordering::SeqCst);
                    progress.report();
                });
            }
        });
        self.report.lock().unwrap().bytes_written = progress.bytes.load(Ordering::SeqCst);
    }

    fn write(&self, action: &Action, progress: &ProgressState) {
        let (track_id, old_path, path, version, estimated) = match action {
            Action::Add {
                track_id,
                path,
                version,
                estimated_bytes,
            } => (*track_id, None, path, version, *estimated_bytes),
            Action::Replace {
                track_id,
                old_path,
                path,
                version,
                estimated_bytes,
            } => (*track_id, Some(old_path), path, version, *estimated_bytes),
            _ => return,
        };
        let part = self
            .card
            .root()
            .join(TMP_DIR)
            .join(format!("{track_id}.part"));
        let size = match self.download(track_id, &part, progress) {
            Ok(size) => size,
            Err(outcome) => {
                let _ = fs::remove_file(&part);
                progress.forget(estimated, 0);
                return match outcome {
                    Outcome::Failed(reason) => self.fail(track_id, path, reason),
                    Outcome::Missing(reason) => {
                        self.report.lock().unwrap().skipped.push(TrackIssue {
                            track_id,
                            path: path.clone(),
                            reason,
                        })
                    }
                    Outcome::Stop(e) => self.halt(e),
                };
            }
        };
        let landed = self
            .may_write(path, track_id)
            .and_then(|target| place(&part, &target).map_err(|e| e.to_string()));
        if let Err(e) = landed {
            let _ = fs::remove_file(&part);
            progress.forget(estimated, size);
            return self.fail(track_id, path, e);
        }
        if let Some(old) = old_path.filter(|old| *old != path) {
            if !self.claimed_by_other(old, track_id) {
                let _ = remove_file(self.card, old);
            }
        }
        self.record(|m| {
            m.tracks.retain(|t| t.track_id != track_id);
            m.tracks.push(ManifestTrack {
                track_id,
                path: path.clone(),
                version: version.clone(),
                size,
                written_at_ms: now_ms(),
            });
        });
        let mut report = self.report.lock().unwrap();
        match old_path {
            None => report.added += 1,
            Some(_) => report.replaced += 1,
        }
    }

    fn fail_playlist(&self, playlist_id: Uuid, path: &str, reason: impl fmt::Display) {
        self.report
            .lock()
            .unwrap()
            .failed_playlists
            .push(PlaylistIssue {
                playlist_id,
                path: path.to_owned(),
                reason: reason.to_string(),
            });
    }

    /// Whether a track, or another playlist than `playlist_id`, owns `path`.
    fn claimed_by_other_playlist(&self, path: &str, playlist_id: Uuid) -> bool {
        let manifest = self.manifest.lock().unwrap();
        manifest.tracks.iter().any(|t| t.path == path)
            || manifest
                .playlists
                .iter()
                .any(|p| p.path == path && p.playlist_id != playlist_id)
    }

    fn delete_playlist(&self, playlist_id: Uuid, path: &str) {
        if !self.claimed_by_other_playlist(path, playlist_id) {
            if let Err(e) = remove_file(self.card, path) {
                return self.fail_playlist(playlist_id, path, e);
            }
        }
        self.record(|m| m.playlists.retain(|p| p.playlist_id != playlist_id));
        self.report.lock().unwrap().playlists_deleted += 1;
    }

    /// Write the playlist with the listed tracks now on the Card, in order,
    /// pointing at the files the manifest records.
    fn write_playlist(&self, playlist_id: Uuid, path: &str, track_ids: &[Uuid]) {
        let on_card: BTreeMap<Uuid, String> = self
            .manifest
            .lock()
            .unwrap()
            .tracks
            .iter()
            .map(|t| (t.track_id, t.path.clone()))
            .collect();
        let (bytes, written) = {
            let mut report = self.report.lock().unwrap();
            let listed: BTreeMap<Uuid, &ListedTrack> = report
                .listing
                .tracks
                .iter()
                .map(|t| (t.track_id, t))
                .collect();
            let mut written = Vec::new();
            let mut entries = Vec::new();
            let mut omitted = Vec::new();
            for id in track_ids {
                match on_card.get(id) {
                    Some(track_path) => {
                        let listed = listed.get(id);
                        written.push(*id);
                        entries.push(M3uEntry {
                            path: track_path,
                            duration_ms: listed.map_or(0, |t| t.duration_ms),
                            artist: listed.and_then(|t| t.artist.as_deref()),
                            title: listed.and_then(|t| t.title.as_deref()),
                        });
                    }
                    None => omitted.push(OmittedEntry {
                        playlist_id,
                        playlist_path: path.to_owned(),
                        track_id: *id,
                    }),
                }
            }
            let bytes = m3u::render(&self.model.playlist_style, path, &entries);
            report.omitted.extend(omitted);
            (bytes, written)
        };

        let target = match self.card.path(path) {
            Ok(target) => target,
            Err(e) => return self.fail_playlist(playlist_id, path, e),
        };
        let own = self
            .manifest
            .lock()
            .unwrap()
            .playlists
            .iter()
            .any(|p| p.path == path && p.playlist_id == playlist_id);
        if self.claimed_by_other_playlist(path, playlist_id)
            || (!own && fs::symlink_metadata(&target).is_ok())
        {
            return self.fail_playlist(
                playlist_id,
                path,
                format!("{path} already holds a file the tool did not write"),
            );
        }
        let part = self
            .card
            .root()
            .join(TMP_DIR)
            .join(format!("{playlist_id}.playlist.part"));
        let landed = fs::File::create(&part)
            .and_then(|mut file| {
                file.write_all(&bytes)?;
                file.sync_all()
            })
            .and_then(|()| place(&part, &target));
        if let Err(e) = landed {
            let _ = fs::remove_file(&part);
            return self.fail_playlist(playlist_id, path, e);
        }
        self.record(|m| {
            m.playlists.retain(|p| p.playlist_id != playlist_id);
            m.playlists.push(ManifestPlaylist {
                playlist_id,
                path: path.to_owned(),
                track_ids: written,
                size: bytes.len() as u64,
                written_at_ms: now_ms(),
                style: Some(self.model.playlist_style.clone()),
            });
        });
        self.report.lock().unwrap().playlists_written += 1;
    }

    /// Download into `part`, retrying transient errors. Returns the size.
    fn download(
        &self,
        track_id: Uuid,
        part: &Path,
        progress: &ProgressState,
    ) -> Result<u64, Outcome> {
        let attempts = self.options.attempts.max(1);
        let mut attempt = 0;
        loop {
            attempt += 1;
            let file = fs::File::create(part)
                .map_err(|e| Outcome::Failed(format!("writing to the Card: {e}")))?;
            let mut out = Counting {
                file,
                written: 0,
                error: None,
                progress,
            };
            let result = self.api.download(track_id, self.profile, &mut out);
            progress.bytes.fetch_sub(out.written, Ordering::SeqCst);
            if let Some(e) = out.error.take() {
                return Err(Outcome::Failed(format!("writing to the Card: {e}")));
            }
            match result {
                Ok(()) => {
                    out.file
                        .sync_all()
                        .map_err(|e| Outcome::Failed(format!("writing to the Card: {e}")))?;
                    progress.bytes.fetch_add(out.written, Ordering::SeqCst);
                    return Ok(out.written);
                }
                Err(e) => match e.kind {
                    ApiErrorKind::Transient if attempt < attempts => {
                        std::thread::sleep(self.options.retry_delay);
                    }
                    ApiErrorKind::Transient | ApiErrorKind::Permanent => {
                        return Err(Outcome::Failed(e.message));
                    }
                    ApiErrorKind::NotFound => return Err(Outcome::Missing(e.message)),
                    ApiErrorKind::Unauthorized => return Err(Outcome::Stop(SyncError::Api(e))),
                },
            }
        }
    }
}

struct ProgressState<'a> {
    started: Instant,
    done: AtomicUsize,
    bytes: AtomicU64,
    total: usize,
    bytes_total: AtomicU64,
    callback: Option<&'a (dyn Fn(&Progress) + Sync)>,
}

impl ProgressState<'_> {
    /// Take a track that will not land out of the totals: its estimate,
    /// and the bytes it had written.
    fn forget(&self, estimated: u64, written: u64) {
        let _ = self
            .bytes_total
            .fetch_update(Ordering::SeqCst, Ordering::SeqCst, |t| {
                Some(t.saturating_sub(estimated))
            });
        self.bytes.fetch_sub(written, Ordering::SeqCst);
    }

    fn report(&self) {
        if let Some(callback) = self.callback {
            callback(&Progress {
                done: self.done.load(Ordering::SeqCst),
                total: self.total,
                bytes_written: self.bytes.load(Ordering::SeqCst),
                bytes_total: self.bytes_total.load(Ordering::SeqCst),
                elapsed: self.started.elapsed(),
            });
        }
    }
}

/// The `.part` file a download streams into, counting bytes for progress.
/// A write error is kept, so it is told apart from a Server error.
struct Counting<'a> {
    file: fs::File,
    written: u64,
    error: Option<io::Error>,
    progress: &'a ProgressState<'a>,
}

impl Write for Counting<'_> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        match self.file.write(buf) {
            Ok(n) => {
                self.written += n as u64;
                self.progress.bytes.fetch_add(n as u64, Ordering::SeqCst);
                self.progress.report();
                Ok(n)
            }
            Err(e) => {
                let copy = io::Error::new(e.kind(), e.to_string());
                self.error = Some(e);
                Err(copy)
            }
        }
    }

    fn flush(&mut self) -> io::Result<()> {
        self.file.flush()
    }
}

/// Rename a finished file into place, creating its folders.
fn place(from: &Path, to: &Path) -> io::Result<()> {
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::rename(from, to)
}

/// Remove a tool-owned file (already gone is fine) and folders it leaves
/// empty.
fn remove_file(card: &Card, path: &str) -> io::Result<()> {
    match fs::remove_file(card.path(path)?) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    prune_empty_parents(card, path)
}

/// Remove `path`'s folders, innermost first, while they are empty. Never
/// the Card root, and never the tool's own `.amaterasu/` folders.
fn prune_empty_parents(card: &Card, path: &str) -> io::Result<()> {
    if Path::new(path).starts_with(STATE_DIR) {
        return Ok(());
    }
    let mut dir = Path::new(path).parent();
    while let Some(d) = dir.filter(|d| !d.as_os_str().is_empty()) {
        if fs::remove_dir(card.root().join(d)).is_err() {
            break;
        }
        dir = d.parent();
    }
    Ok(())
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}
