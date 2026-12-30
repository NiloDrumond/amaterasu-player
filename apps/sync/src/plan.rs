//! The planner: a pure function from what the Server lists and what the Card
//! holds to the actions that make the Card match, plus a budget check.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

use uuid::Uuid;

use crate::card::{CardManifest, ManifestPlaylist, ManifestTrack};
use crate::listing::{CardListing, ListedPlaylist, ListedTrack};
use crate::model::PlayerModel;

/// Sizes of files actually found on the Card, by Card-relative path. The
/// caller only needs to look at paths the Card Manifest names.
pub type ObservedFiles = BTreeMap<String, u64>;

/// Everything the planner looks at.
#[derive(Debug, Clone, Copy)]
pub struct PlanInput<'a> {
    pub listing: &'a CardListing,
    pub manifest: &'a CardManifest,
    pub observed: &'a ObservedFiles,
    pub model: &'a PlayerModel,
    /// Free bytes on the Card right now.
    pub free_space: u64,
}

/// One step that changes the Card or its manifest.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Action {
    /// Download a track the Card does not hold (or no longer holds intact).
    Add {
        track_id: Uuid,
        path: String,
        version: String,
        estimated_bytes: u64,
    },
    /// Download a new version of a track the Card holds, at `path`, then
    /// remove `old_path` if it differs.
    Replace {
        track_id: Uuid,
        old_path: String,
        path: String,
        version: String,
        estimated_bytes: u64,
    },
    /// Rename a tool-owned file whose content is unchanged.
    Move {
        track_id: Uuid,
        from: String,
        to: String,
    },
    /// Remove a tool-owned file (and any folders it leaves empty), then its
    /// manifest entry. The file may already be gone (deleted by hand).
    Delete { track_id: Uuid, path: String },
    /// (Re)write a playlist file listing `track_ids` in order.
    WritePlaylist {
        playlist_id: Uuid,
        path: String,
        track_ids: Vec<Uuid>,
    },
    /// Remove a tool-owned playlist file, then its manifest entry. The file
    /// may already be gone.
    DeletePlaylist { playlist_id: Uuid, path: String },
}

/// A plan, in execution order: deletes, moves, adds and replaces, playlists.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plan {
    pub actions: Vec<Action>,
    pub budget: Budget,
}

/// The numbers behind the budget check.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Budget {
    /// Player model name, for messages.
    pub model: String,
    /// Files counted against the track limit once the plan has run.
    pub final_track_count: u64,
    pub track_limit: u64,
    /// Estimated bytes the adds and replaces download.
    pub bytes_to_write: u64,
    /// Bytes the deletes and replaces free.
    pub bytes_freed: u64,
    pub free_space: u64,
    pub safety_margin: u64,
}

/// Why a plan may not run, with the overage spelled out. Its `Display` is
/// the message to show.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Overage {
    /// Tracks over the limit, if any.
    pub tracks_over: Option<u64>,
    /// Bytes over the usable free space, if any.
    pub bytes_over: Option<u64>,
    pub budget: Budget,
}

/// Plan the sync. No IO: everything comes in through `input`.
///
/// A manifest entry counts only if its file is on the Card at the recorded
/// size; otherwise the track is planned as if the Card never had it. Files
/// absent from the manifest never appear in the plan.
pub fn plan(input: &PlanInput) -> Plan {
    let listed: BTreeMap<Uuid, &ListedTrack> = input
        .listing
        .tracks
        .iter()
        .map(|t| (t.track_id, t))
        .collect();

    let mut deletes = Vec::new();
    let mut moves = Vec::new();
    let mut writes = Vec::new();
    let mut bytes_to_write = 0u64;
    let mut bytes_freed = 0u64;
    let mut held: BTreeMap<Uuid, &ManifestTrack> = BTreeMap::new();

    for entry in &input.manifest.tracks {
        let on_card = input.observed.get(&entry.path).copied();
        let intact = on_card == Some(entry.size);
        match (listed.get(&entry.track_id), intact) {
            (Some(_), true) => {
                held.insert(entry.track_id, entry);
            }
            (None, _) => {
                bytes_freed += on_card.unwrap_or(0);
                deletes.push(Action::Delete {
                    track_id: entry.track_id,
                    path: entry.path.clone(),
                });
            }
            // Listed but damaged: the Add below overwrites it in place, or a
            // stale copy elsewhere is deleted first.
            (Some(t), false) => match on_card {
                Some(size) if t.path != entry.path => {
                    bytes_freed += size;
                    deletes.push(Action::Delete {
                        track_id: entry.track_id,
                        path: entry.path.clone(),
                    });
                }
                Some(size) => bytes_freed += size,
                None => {}
            },
        }
    }

    let mut seen = BTreeSet::new();
    for t in input
        .listing
        .tracks
        .iter()
        .filter(|t| seen.insert(t.track_id))
    {
        match held.get(&t.track_id) {
            Some(entry) if entry.version == t.version => {
                if entry.path != t.path {
                    moves.push(Action::Move {
                        track_id: t.track_id,
                        from: entry.path.clone(),
                        to: t.path.clone(),
                    });
                }
            }
            Some(entry) => {
                bytes_to_write += t.estimated_bytes;
                bytes_freed += entry.size;
                writes.push(Action::Replace {
                    track_id: t.track_id,
                    old_path: entry.path.clone(),
                    path: t.path.clone(),
                    version: t.version.clone(),
                    estimated_bytes: t.estimated_bytes,
                });
            }
            None => {
                bytes_to_write += t.estimated_bytes;
                writes.push(Action::Add {
                    track_id: t.track_id,
                    path: t.path.clone(),
                    version: t.version.clone(),
                    estimated_bytes: t.estimated_bytes,
                });
            }
        }
    }

    // A playlist names its tracks' paths and tags: when one of them moves
    // or is rewritten, the playlist is too.
    let touched: BTreeSet<Uuid> = moves
        .iter()
        .chain(&writes)
        .filter_map(|a| match a {
            Action::Move { track_id, .. }
            | Action::Add { track_id, .. }
            | Action::Replace { track_id, .. } => Some(*track_id),
            _ => None,
        })
        .collect();

    let mut actions = deletes;
    actions.extend(moves);
    actions.extend(writes);
    actions.extend(plan_playlists(input, &touched));

    let mut final_track_count = listed.len() as u64;
    if input.model.playlists_count_toward_limit {
        final_track_count += input.listing.playlists.len() as u64;
    }
    Plan {
        actions,
        budget: Budget {
            model: input.model.name.clone(),
            final_track_count,
            track_limit: u64::from(input.model.track_limit),
            bytes_to_write,
            bytes_freed,
            free_space: input.free_space,
            safety_margin: input.model.safety_margin_bytes,
        },
    }
}

/// Playlist deletes, then playlist writes. A playlist is rewritten when it is
/// new, its file moved or is not intact, its tracks or their order differ
/// from what was last written, one of its tracks is `touched` (moved, added
/// or replaced), or it was written in another playlist style. Playlist bytes
/// are too small to budget.
fn plan_playlists(input: &PlanInput, touched: &BTreeSet<Uuid>) -> Vec<Action> {
    let style = &input.model.playlist_style;
    let wanted: BTreeMap<Uuid, (String, &ListedPlaylist)> = input
        .listing
        .playlists
        .iter()
        .map(|p| (p.playlist_id, (style.file_path(&p.file_name), p)))
        .collect();

    let mut deletes = Vec::new();
    let mut current: BTreeMap<Uuid, &ManifestPlaylist> = BTreeMap::new();
    for entry in &input.manifest.playlists {
        let intact = input.observed.get(&entry.path) == Some(&entry.size);
        match wanted.get(&entry.playlist_id) {
            Some((path, _)) if *path == entry.path => {
                if intact {
                    current.insert(entry.playlist_id, entry);
                }
            }
            _ => deletes.push(Action::DeletePlaylist {
                playlist_id: entry.playlist_id,
                path: entry.path.clone(),
            }),
        }
    }

    let mut writes = Vec::new();
    let mut seen = BTreeSet::new();
    for p in &input.listing.playlists {
        if !seen.insert(p.playlist_id) {
            continue;
        }
        let up_to_date = current.get(&p.playlist_id).is_some_and(|entry| {
            entry.track_ids == p.track_ids
                && entry.style.as_ref() == Some(style)
                && !entry.track_ids.iter().any(|id| touched.contains(id))
        });
        if !up_to_date {
            writes.push(Action::WritePlaylist {
                playlist_id: p.playlist_id,
                path: wanted[&p.playlist_id].0.clone(),
                track_ids: p.track_ids.clone(),
            });
        }
    }

    deletes.extend(writes);
    deletes
}

impl Budget {
    /// Space usable for writing: free space minus the safety margin.
    pub fn usable_space(&self) -> u64 {
        self.free_space.saturating_sub(self.safety_margin)
    }

    /// Net bytes the plan adds to the Card (zero if it frees more).
    pub fn net_bytes(&self) -> u64 {
        self.bytes_to_write.saturating_sub(self.bytes_freed)
    }

    /// `Ok` when the plan fits both the track limit and the free space:
    /// `final_track_count <= track_limit` and
    /// `bytes_to_write - bytes_freed <= free_space - safety_margin`.
    pub fn check(&self) -> Result<(), Overage> {
        let tracks_over =
            Some(self.final_track_count.saturating_sub(self.track_limit)).filter(|&n| n > 0);
        let bytes_over =
            Some(self.net_bytes().saturating_sub(self.usable_space())).filter(|&n| n > 0);
        if tracks_over.is_none() && bytes_over.is_none() {
            return Ok(());
        }
        Err(Overage {
            tracks_over,
            bytes_over,
            budget: self.clone(),
        })
    }
}

impl fmt::Display for Overage {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let b = &self.budget;
        if let Some(over) = self.tracks_over {
            write!(
                f,
                "{} tracks is {over} over the {} limit of {}",
                b.final_track_count, b.model, b.track_limit
            )?;
        }
        if let Some(over) = self.bytes_over {
            if self.tracks_over.is_some() {
                f.write_str("; ")?;
            }
            write!(
                f,
                "needs {} bytes but only {} are usable ({} free, {} kept as margin): {over} bytes over",
                b.net_bytes(),
                b.usable_space(),
                b.free_space,
                b.safety_margin
            )?;
        }
        Ok(())
    }
}

impl std::error::Error for Overage {}
