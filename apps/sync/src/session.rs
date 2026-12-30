//! Bearer sessions (ADR 0002), kept in the user's config directory on this
//! computer, keyed by Server identity, and never on the Card.

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Overrides the config directory (for tests and odd setups).
pub const CONFIG_DIR_ENV: &str = "AMATERASU_SYNC_CONFIG_DIR";

const FILE_NAME: &str = "sessions.json";
const SCHEMA_VERSION: u32 = 1;

/// One signed-in Server.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    /// The Server address signed in at, normalised.
    pub server: String,
    /// The Server's `instanceId`: what the session is keyed by.
    pub instance_id: String,
    pub account_id: Uuid,
    pub email: String,
    /// Sent as `Authorization: Bearer`.
    pub session_id: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionFile {
    schema_version: u32,
    /// Oldest first; the last one is the latest sign-in.
    sessions: Vec<Session>,
}

/// The sessions file in one directory.
pub struct SessionStore {
    path: PathBuf,
}

impl SessionStore {
    /// The store in `dir`.
    pub fn at(dir: impl AsRef<Path>) -> Self {
        SessionStore {
            path: dir.as_ref().join(FILE_NAME),
        }
    }

    /// The store in `$AMATERASU_SYNC_CONFIG_DIR`, or the user's config
    /// directory (`~/.config/amaterasu-sync` on Linux).
    pub fn default_location() -> io::Result<Self> {
        if let Some(dir) = std::env::var_os(CONFIG_DIR_ENV) {
            return Ok(Self::at(dir));
        }
        use etcetera::base_strategy::{choose_base_strategy, BaseStrategy};
        let strategy = choose_base_strategy()
            .map_err(|e| io::Error::new(io::ErrorKind::NotFound, e.to_string()))?;
        Ok(Self::at(strategy.config_dir().join("amaterasu-sync")))
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn all(&self) -> io::Result<Vec<Session>> {
        Ok(self.read()?.sessions)
    }

    /// The session for the Server with this `instanceId`.
    pub fn for_instance(&self, instance_id: &str) -> io::Result<Option<Session>> {
        Ok(self
            .all()?
            .into_iter()
            .find(|s| s.instance_id == instance_id))
    }

    /// The session for a Server named by address or instance id.
    pub fn find(&self, server: &str) -> io::Result<Option<Session>> {
        let address = normalize_address(server);
        let wanted = server.trim();
        Ok(self
            .all()?
            .into_iter()
            .find(|s| s.server == address || s.instance_id == wanted))
    }

    /// The last session signed in.
    pub fn latest(&self) -> io::Result<Option<Session>> {
        Ok(self.all()?.pop())
    }

    /// Keep `session`, replacing any for the same Server, as the latest.
    pub fn save(&self, session: Session) -> io::Result<()> {
        let mut file = self.read()?;
        file.sessions
            .retain(|s| s.instance_id != session.instance_id);
        file.sessions.push(session);
        self.write(&file)
    }

    /// Forget the session for this Server.
    pub fn remove(&self, instance_id: &str) -> io::Result<()> {
        let mut file = self.read()?;
        file.sessions.retain(|s| s.instance_id != instance_id);
        self.write(&file)
    }

    fn read(&self) -> io::Result<SessionFile> {
        match fs::read(&self.path) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| {
                io::Error::new(
                    io::ErrorKind::InvalidData,
                    format!("{}: {e}", self.path.display()),
                )
            }),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(SessionFile {
                schema_version: SCHEMA_VERSION,
                sessions: Vec::new(),
            }),
            Err(e) => Err(e),
        }
    }

    /// Write a private temp file and rename it over the sessions file.
    fn write(&self, file: &SessionFile) -> io::Result<()> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent)?;
        }
        let tmp = self.path.with_extension("json.tmp");
        let mut options = fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut out = options.open(&tmp)?;
        out.write_all(&serde_json::to_vec_pretty(file)?)?;
        out.sync_all()?;
        drop(out);
        fs::rename(&tmp, &self.path)
    }
}

/// A Server address as stored: trimmed, no trailing `/`, `https://` when no
/// scheme was given.
pub fn normalize_address(address: &str) -> String {
    let trimmed = address.trim().trim_end_matches('/');
    if trimmed.contains("://") {
        trimmed.to_owned()
    } else {
        format!("https://{trimmed}")
    }
}
