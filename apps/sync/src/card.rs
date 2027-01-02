//! What the tool keeps on the Card under `.amaterasu/`: the Card binding, the
//! Card Selection and the Card Manifest. All JSON, with a schema version.
//!
//! [`Card`] is the filesystem boundary: a directory root plus a
//! [`FreeSpace`] source, so tests can simulate a full Card.

use std::fs;
use std::io::{self, Write};
use std::path::{Component, Path, PathBuf};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::model::{ModelName, PlayerModel, PlaylistStyle, PlaylistStyleOverride};

/// Current schema version of the files in `.amaterasu/`.
pub const SCHEMA_VERSION: u32 = 1;

/// Folder on the Card that holds the tool's own files.
pub const STATE_DIR: &str = ".amaterasu";
/// Card binding file, relative to the Card root.
pub const BINDING_FILE: &str = ".amaterasu/card.json";
/// Card Selection file, relative to the Card root.
pub const SELECTION_FILE: &str = ".amaterasu/selection.json";
/// Card Manifest file, relative to the Card root.
pub const MANIFEST_FILE: &str = ".amaterasu/manifest.json";
/// Folder for `.part` files, relative to the Card root.
pub const TMP_DIR: &str = ".amaterasu/tmp";

/// Where a move parks a track's file between its two phases (so tracks can
/// swap paths). A run cut in between leaves it here; the next run finds it.
pub fn staged_move_path(track_id: Uuid) -> String {
    format!("{TMP_DIR}/{track_id}.move")
}

/// The Download profile a Card's tracks are fetched in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, clap::ValueEnum)]
pub enum Profile {
    /// MP3 at 320 kbps, fully tagged.
    #[serde(rename = "mp3-320")]
    #[value(name = "mp3-320")]
    Mp3_320,
    /// The original files, bit for bit.
    #[serde(rename = "original")]
    #[value(name = "original")]
    Original,
}

impl Profile {
    /// The wire name, as the Server's `profile` parameter takes it.
    pub fn as_str(self) -> &'static str {
        match self {
            Profile::Mp3_320 => "mp3-320",
            Profile::Original => "original",
        }
    }
}

impl std::fmt::Display for Profile {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Which Server and Account a Card belongs to, and the rules it follows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardBinding {
    pub schema_version: u32,
    /// The Server's `instanceId`.
    pub instance_id: String,
    pub account_id: Uuid,
    pub model: ModelName,
    pub profile: Profile,
    /// Changes to the model's playlist style for this Card, edited by hand
    /// (see [`PlaylistStyleOverride`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub playlist_style: Option<PlaylistStyleOverride>,
}

/// The sources whose tracks belong on the Card.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardSelection {
    pub schema_version: u32,
    pub entries: Vec<SelectionEntry>,
}

/// One Card Selection entry, as the API names it: `{ kind, id? }`.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectionEntry {
    pub kind: SelectionKind,
    /// Absent for `favorites`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<Uuid>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SelectionKind {
    Collection,
    Playlist,
    Favorites,
    Album,
    Artist,
}

/// The tool's record of every file it wrote. Files absent from it are not the
/// tool's and are never touched.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardManifest {
    pub schema_version: u32,
    pub tracks: Vec<ManifestTrack>,
    #[serde(default)]
    pub playlists: Vec<ManifestPlaylist>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestTrack {
    pub track_id: Uuid,
    /// Card-relative path, `/` separators.
    pub path: String,
    pub version: String,
    /// Size in bytes of the file as written.
    pub size: u64,
    /// Write time, milliseconds since the Unix epoch.
    pub written_at_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestPlaylist {
    pub playlist_id: Uuid,
    /// Card-relative path of the playlist file.
    pub path: String,
    /// Tracks the file lists, in order, as written (failed tracks omitted).
    pub track_ids: Vec<Uuid>,
    pub size: u64,
    pub written_at_ms: u64,
    /// The playlist style the file was written in; another style rewrites it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<PlaylistStyle>,
}

impl CardManifest {
    pub fn new() -> Self {
        CardManifest {
            schema_version: SCHEMA_VERSION,
            ..Default::default()
        }
    }
}

impl CardSelection {
    pub fn new() -> Self {
        CardSelection {
            schema_version: SCHEMA_VERSION,
            ..Default::default()
        }
    }
}

impl CardBinding {
    pub fn new(instance_id: &str, account_id: Uuid, model: ModelName, profile: Profile) -> Self {
        CardBinding {
            schema_version: SCHEMA_VERSION,
            instance_id: instance_id.to_owned(),
            account_id,
            model,
            profile,
            playlist_style: None,
        }
    }

    /// The Card's Player model, with this binding's playlist style changes.
    pub fn player_model(&self) -> PlayerModel {
        let mut model = self.model.rules();
        if let Some(changes) = &self.playlist_style {
            model.playlist_style = model.playlist_style.with(changes);
        }
        model
    }
}

/// Where the Card's free space comes from.
pub trait FreeSpace: Send + Sync {
    fn free_bytes(&self, root: &Path) -> io::Result<u64>;
}

/// The filesystem's own answer (what a user may still write).
#[derive(Debug, Clone, Copy, Default)]
pub struct DiskFreeSpace;

impl FreeSpace for DiskFreeSpace {
    fn free_bytes(&self, root: &Path) -> io::Result<u64> {
        fs4::available_space(root)
    }
}

/// A fixed number of free bytes, whatever the disk says.
#[derive(Debug, Clone, Copy)]
pub struct FixedFreeSpace(pub u64);

impl FreeSpace for FixedFreeSpace {
    fn free_bytes(&self, _root: &Path) -> io::Result<u64> {
        Ok(self.0)
    }
}

/// A Card mounted at a directory root.
pub struct Card {
    root: PathBuf,
    space: Box<dyn FreeSpace>,
}

impl Card {
    /// The Card at `root`, with free space from the filesystem.
    pub fn open(root: impl Into<PathBuf>) -> Self {
        Self::with_free_space(root, DiskFreeSpace)
    }

    pub fn with_free_space(root: impl Into<PathBuf>, space: impl FreeSpace + 'static) -> Self {
        Card {
            root: root.into(),
            space: Box::new(space),
        }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn free_space(&self) -> io::Result<u64> {
        self.space.free_bytes(&self.root)
    }

    /// Make a blank directory a Card: binding, empty Card Selection, empty
    /// Card Manifest. Refuses a directory that is already a Card.
    pub fn init(&self, binding: &CardBinding) -> io::Result<()> {
        if self.binding()?.is_some() {
            return Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                format!("{} is already a Card", self.root.display()),
            ));
        }
        self.write_binding(binding)?;
        self.write_selection(&CardSelection::new())?;
        self.write_manifest(&CardManifest::new())
    }

    /// The binding, or `None` when this directory is not a Card.
    pub fn binding(&self) -> io::Result<Option<CardBinding>> {
        self.read_json(BINDING_FILE)
    }

    pub fn write_binding(&self, binding: &CardBinding) -> io::Result<()> {
        self.write_json(BINDING_FILE, binding)
    }

    /// The Card Selection (empty if none was saved).
    pub fn selection(&self) -> io::Result<CardSelection> {
        Ok(self
            .read_json(SELECTION_FILE)?
            .unwrap_or_else(CardSelection::new))
    }

    pub fn write_selection(&self, selection: &CardSelection) -> io::Result<()> {
        self.write_json(SELECTION_FILE, selection)
    }

    /// Add an entry; returns `false` if it was already selected.
    pub fn add_to_selection(&self, entry: SelectionEntry) -> io::Result<bool> {
        let mut selection = self.selection()?;
        if selection.entries.contains(&entry) {
            return Ok(false);
        }
        selection.entries.push(entry);
        self.write_selection(&selection).map(|()| true)
    }

    /// Remove an entry; returns `false` if it was not selected.
    pub fn remove_from_selection(&self, entry: &SelectionEntry) -> io::Result<bool> {
        let mut selection = self.selection()?;
        let before = selection.entries.len();
        selection.entries.retain(|e| e != entry);
        if selection.entries.len() == before {
            return Ok(false);
        }
        self.write_selection(&selection).map(|()| true)
    }

    /// The Card Manifest (empty if none was saved).
    pub fn manifest(&self) -> io::Result<CardManifest> {
        Ok(self
            .read_json(MANIFEST_FILE)?
            .unwrap_or_else(CardManifest::new))
    }

    /// Save the Card Manifest atomically.
    pub fn write_manifest(&self, manifest: &CardManifest) -> io::Result<()> {
        self.write_json(MANIFEST_FILE, manifest)
    }

    /// Absolute path of a Card-relative, `/`-separated path. Refuses paths
    /// that could leave the Card (absolute, `..`, empty).
    pub fn path(&self, relative: &str) -> io::Result<PathBuf> {
        let rel = Path::new(relative);
        let normal =
            !relative.is_empty() && rel.components().all(|c| matches!(c, Component::Normal(_)));
        if !normal {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("not a Card-relative path: {relative:?}"),
            ));
        }
        Ok(self.root.join(rel))
    }

    /// Size of a file on the Card, or `None` if there is no file there.
    pub fn file_size(&self, relative: &str) -> Option<u64> {
        let meta = fs::metadata(self.path(relative).ok()?).ok()?;
        meta.is_file().then_some(meta.len())
    }

    fn read_json<T: DeserializeOwned>(&self, relative: &str) -> io::Result<Option<T>> {
        match fs::read(self.root.join(relative)) {
            Ok(bytes) => serde_json::from_slice(&bytes).map(Some).map_err(|e| {
                io::Error::new(io::ErrorKind::InvalidData, format!("{relative}: {e}"))
            }),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e),
        }
    }

    /// Write to a sibling temp file, flush it to disk, rename over the target.
    fn write_json<T: Serialize>(&self, relative: &str, value: &T) -> io::Result<()> {
        let target = self.root.join(relative);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        let tmp = target.with_extension("json.tmp");
        let bytes = serde_json::to_vec_pretty(value)?;
        let mut file = fs::File::create(&tmp)?;
        file.write_all(&bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&tmp, &target)
    }
}
