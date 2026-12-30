//! The `ServerApi` seam: everything the sync engine asks of a Server. The
//! real implementation speaks HTTP with a bearer session; tests use
//! [`crate::fake::FakeServer`].

use std::fmt;
use std::io::Write;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::card::{Profile, SelectionEntry};
use crate::listing::CardListing;
use crate::model::ModelName;

/// Which Server and Account the session belongs to. A Card is bound to one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServerIdentity {
    /// The Server's `instanceId`.
    pub instance_id: String,
    pub account_id: Uuid,
}

/// Body of the Card Listing request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListingRequest {
    pub profile: Profile,
    /// The Server's path rules follow it.
    pub model: ModelName,
    pub selection: Vec<SelectionEntry>,
}

/// A Server, as the sync engine sees it. Calls may come from several threads
/// at once (downloads run concurrently).
pub trait ServerApi: Sync {
    /// Who the session is signed in as.
    fn identity(&self) -> Result<ServerIdentity, ApiError>;

    /// Resolve a Card Selection into a Card Listing.
    fn card_listing(&self, request: &ListingRequest) -> Result<CardListing, ApiError>;

    /// Stream a track's bytes for `profile` into `out`. On error, whatever was
    /// written so far is discarded by the caller.
    fn download(
        &self,
        track_id: Uuid,
        profile: Profile,
        out: &mut dyn Write,
    ) -> Result<(), ApiError>;
}

/// Why a Server call failed; `kind` decides what the engine does next.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApiError {
    pub kind: ApiErrorKind,
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ApiErrorKind {
    /// Worth retrying: network blip, timeout, 5xx.
    Transient,
    /// Retrying will not help; the track is reported as failed.
    Permanent,
    /// The track is gone on the Server (deleted, source file missing); the
    /// track is reported as skipped.
    NotFound,
    /// The session expired or was revoked: sign in again.
    Unauthorized,
}

impl ApiError {
    pub fn new(kind: ApiErrorKind, message: impl Into<String>) -> Self {
        ApiError {
            kind,
            message: message.into(),
        }
    }
}

impl fmt::Display for ApiError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for ApiError {}
