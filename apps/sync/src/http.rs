//! The real [`ServerApi`]: the Server's HTTP API with a bearer session
//! (ADR 0002), plus sign-in and the library lookups `select` needs.

use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use reqwest::blocking::{Client, RequestBuilder, Response};
use reqwest::StatusCode;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::api::{ApiError, ApiErrorKind, ListingRequest, ServerApi, ServerIdentity};
use crate::card::{SelectionEntry, SelectionKind};
use crate::listing::CardListing;
use crate::session::{normalize_address, Session};

/// How long a JSON call may take (a large Card Listing takes a while).
const JSON_TIMEOUT: Duration = Duration::from_secs(300);
/// How long one download may take, encoding on the Server included.
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(60 * 60);
/// How many matches a name lookup asks for.
const LOOKUP_LIMIT: u32 = 100;

/// A Server reached over HTTP.
pub struct HttpServer {
    client: Client,
    base: String,
    session: Option<Session>,
    /// Set once the Server refused the session as expired or revoked.
    expired: AtomicBool,
}

/// Something in the library a selection entry can name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Candidate {
    pub id: Uuid,
    pub name: String,
    /// Extra words to tell same-named candidates apart (an album's year).
    pub detail: Option<String>,
}

impl HttpServer {
    /// A client for `address` with no session yet.
    pub fn anonymous(address: &str) -> Result<Self, ApiError> {
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .timeout(None)
            .user_agent(concat!("amaterasu-sync/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|e| ApiError::new(ApiErrorKind::Permanent, e.to_string()))?;
        Ok(HttpServer {
            client,
            base: normalize_address(address),
            session: None,
            expired: AtomicBool::new(false),
        })
    }

    /// A client signed in with a stored session.
    pub fn signed_in(session: &Session) -> Result<Self, ApiError> {
        let mut server = Self::anonymous(&session.server)?;
        server.session = Some(session.clone());
        Ok(server)
    }

    /// Check that `address` is an Amaterasu Server, sign in as the app (the
    /// session comes back in the body), and find out who that is.
    pub fn sign_in(address: &str, email: &str, password: &str) -> Result<Session, ApiError> {
        let mut server = Self::anonymous(address)?;
        let info: ServerInfo = server.get_json("/api/server").map_err(|e| {
            ApiError::new(
                e.kind,
                format!("{} did not answer as a Server: {}", server.base, e.message),
            )
        })?;
        let instance_id = match (info.product.as_deref(), info.instance_id) {
            (Some("amaterasu"), Some(id)) => id,
            _ => {
                return Err(ApiError::new(
                    ApiErrorKind::Permanent,
                    format!("{} is not an Amaterasu Server", server.base),
                ))
            }
        };

        let request = server
            .client
            .post(server.url("/api/auth/sign-in"))
            .json(&SignIn {
                email,
                password,
                client: "app",
            });
        let signed: SignedIn = match server.send(request, JSON_TIMEOUT) {
            Ok(response) => read_json(response)?,
            Err(e) if e.kind == ApiErrorKind::Unauthorized => {
                return Err(ApiError::new(
                    ApiErrorKind::Unauthorized,
                    "Wrong email or password",
                ))
            }
            Err(e) => return Err(e),
        };

        server.session = Some(Session {
            server: server.base.clone(),
            instance_id: instance_id.clone(),
            account_id: Uuid::nil(),
            email: email.to_owned(),
            session_id: signed.session_id.clone(),
        });
        let me: Me = server.get_json("/api/auth/me")?;
        Ok(Session {
            server: server.base,
            instance_id,
            account_id: me.id,
            email: me.email.unwrap_or_else(|| email.to_owned()),
            session_id: signed.session_id,
        })
    }

    /// Whether the Server has refused this client's session as expired or
    /// revoked, so signing in again could help.
    pub fn session_expired(&self) -> bool {
        self.expired.load(Ordering::SeqCst)
    }

    /// End the session on the Server.
    pub fn sign_out(&self) -> Result<(), ApiError> {
        let request = self.client.post(self.url("/api/auth/sign-out"));
        self.send(request, JSON_TIMEOUT).map(drop)
    }

    /// Library items of `kind` whose name contains `query` (as the Server's
    /// own search sees it).
    pub fn candidates(&self, kind: SelectionKind, query: &str) -> Result<Vec<Candidate>, ApiError> {
        let q = |path: &str| {
            let mut url = reqwest::Url::parse(&self.url(path)).expect("valid base address");
            url.query_pairs_mut()
                .append_pair("q", query)
                .append_pair("limit", &LOOKUP_LIMIT.to_string());
            url
        };
        let named = |id, name| Candidate {
            id,
            name,
            detail: None,
        };
        Ok(match kind {
            SelectionKind::Favorites => Vec::new(),
            SelectionKind::Collection => {
                // Collections are few and the endpoint has no query: match here.
                let all: Vec<NamedItem> = self.get_json("/api/collections")?;
                let needle = query.to_lowercase();
                all.into_iter()
                    .filter(|c| c.name.to_lowercase().contains(&needle))
                    .map(|c| named(c.id, c.name))
                    .collect()
            }
            SelectionKind::Playlist => {
                let page: Page<NamedItem> = self.get_json_url(q("/api/playlists"))?;
                page.data.into_iter().map(|p| named(p.id, p.name)).collect()
            }
            SelectionKind::Artist => {
                let page: Page<NamedItem> = self.get_json_url(q("/api/artists"))?;
                page.data.into_iter().map(|a| named(a.id, a.name)).collect()
            }
            SelectionKind::Album => {
                let albums: Vec<AlbumItem> = self.get_json_url(q("/api/albums/search"))?;
                albums
                    .into_iter()
                    .map(|a| Candidate {
                        id: a.id,
                        name: a.title,
                        detail: a.date.and_then(|d| d.get(..4).map(str::to_owned)),
                    })
                    .collect()
            }
        })
    }

    /// The current name of what an entry selects, or `None` when it is gone
    /// (or another Account's). Favourites are always there.
    pub fn name_of(&self, entry: &SelectionEntry) -> Result<Option<String>, ApiError> {
        let Some(id) = entry.id else {
            return Ok(Some("favorites".to_owned()));
        };
        let result = match entry.kind {
            SelectionKind::Favorites => return Ok(Some("favorites".to_owned())),
            SelectionKind::Collection => self
                .get_json::<NamedItem>(&format!("/api/collections/{id}"))
                .map(|c| c.name),
            SelectionKind::Playlist => self
                .get_json::<NamedItem>(&format!("/api/playlists/{id}"))
                .map(|p| p.name),
            SelectionKind::Artist => self
                .get_json::<NamedItem>(&format!("/api/artists/{id}"))
                .map(|a| a.name),
            SelectionKind::Album => self
                .get_json::<AlbumItem>(&format!("/api/albums/{id}"))
                .map(|a| a.title),
        };
        match result {
            Ok(name) => Ok(Some(name)),
            Err(e) if e.kind == ApiErrorKind::NotFound => Ok(None),
            Err(e) => Err(e),
        }
    }

    fn url(&self, path: &str) -> String {
        format!("{}{path}", self.base)
    }

    fn get_json<T: DeserializeOwned>(&self, path: &str) -> Result<T, ApiError> {
        self.get_json_url(
            reqwest::Url::parse(&self.url(path)).map_err(|e| {
                ApiError::new(ApiErrorKind::Permanent, format!("{}: {e}", self.base))
            })?,
        )
    }

    fn get_json_url<T: DeserializeOwned>(&self, url: reqwest::Url) -> Result<T, ApiError> {
        read_json(self.send(self.client.get(url), JSON_TIMEOUT)?)
    }

    /// Send with the session, and turn anything but a 2xx into an error.
    fn send(&self, request: RequestBuilder, timeout: Duration) -> Result<Response, ApiError> {
        let request = match &self.session {
            Some(session) => request.bearer_auth(&session.session_id),
            None => request,
        };
        let response = request.timeout(timeout).send().map_err(|e| {
            ApiError::new(
                ApiErrorKind::Transient,
                format!("could not reach {}: {}", self.base, error_chain(&e)),
            )
        })?;
        let status = response.status();
        if status.is_success() {
            return Ok(response);
        }
        let kind = classify(status);
        let message = if kind == ApiErrorKind::Unauthorized && self.session.is_some() {
            self.expired.store(true, Ordering::SeqCst);
            format!(
                "the session for {0} has expired or was revoked: sign in again with `amaterasu-sync login {0}`",
                self.base
            )
        } else {
            let detail = response
                .json::<ErrorBody>()
                .ok()
                .and_then(|b| b.error)
                .unwrap_or_else(|| status.to_string());
            format!("{}: {detail}", status.as_u16())
        };
        Err(ApiError::new(kind, message))
    }
}

impl ServerApi for HttpServer {
    fn identity(&self) -> Result<ServerIdentity, ApiError> {
        let session = self.session.as_ref().ok_or_else(|| {
            ApiError::new(
                ApiErrorKind::Unauthorized,
                "not signed in: run `amaterasu-sync login`",
            )
        })?;
        Ok(ServerIdentity {
            instance_id: session.instance_id.clone(),
            account_id: session.account_id,
        })
    }

    fn card_listing(&self, request: &ListingRequest) -> Result<CardListing, ApiError> {
        let builder = self
            .client
            .post(self.url("/api/card-listing"))
            .json(request);
        read_json(self.send(builder, JSON_TIMEOUT)?)
    }

    fn download(&self, track_id: Uuid, profile: &str, out: &mut dyn Write) -> Result<(), ApiError> {
        let mut url = reqwest::Url::parse(&self.url(&format!("/api/tracks/{track_id}/download")))
            .map_err(|e| ApiError::new(ApiErrorKind::Permanent, e.to_string()))?;
        url.query_pairs_mut().append_pair("profile", profile);
        let mut response = self.send(self.client.get(url), DOWNLOAD_TIMEOUT)?;
        response.copy_to(out).map(drop).map_err(|e| {
            ApiError::new(
                ApiErrorKind::Transient,
                format!("download of {track_id} broke off: {}", error_chain(&e)),
            )
        })
    }
}

/// What the engine does with a status: retry, skip the track, stop, or fail it.
fn classify(status: StatusCode) -> ApiErrorKind {
    match status {
        StatusCode::UNAUTHORIZED => ApiErrorKind::Unauthorized,
        StatusCode::NOT_FOUND | StatusCode::GONE => ApiErrorKind::NotFound,
        StatusCode::REQUEST_TIMEOUT | StatusCode::TOO_MANY_REQUESTS => ApiErrorKind::Transient,
        s if s.is_server_error() => ApiErrorKind::Transient,
        _ => ApiErrorKind::Permanent,
    }
}

fn read_json<T: DeserializeOwned>(response: Response) -> Result<T, ApiError> {
    let url = response.url().path().to_owned();
    response.json().map_err(|e| {
        let kind = if e.is_decode() {
            ApiErrorKind::Permanent
        } else {
            ApiErrorKind::Transient
        };
        ApiError::new(
            kind,
            format!("unexpected answer from {url}: {}", error_chain(&e)),
        )
    })
}

fn error_chain(e: &dyn std::error::Error) -> String {
    let mut text = e.to_string();
    let mut source = e.source();
    while let Some(inner) = source {
        text.push_str(": ");
        text.push_str(&inner.to_string());
        source = inner.source();
    }
    text
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SignIn<'a> {
    email: &'a str,
    password: &'a str,
    client: &'a str,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SignedIn {
    session_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ServerInfo {
    #[serde(default)]
    product: Option<String>,
    #[serde(default)]
    instance_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Me {
    id: Uuid,
    #[serde(default)]
    email: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ErrorBody {
    #[serde(default)]
    error: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Page<T> {
    data: Vec<T>,
}

/// A collection, playlist or artist: all have an id and a name.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NamedItem {
    id: Uuid,
    name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AlbumItem {
    id: Uuid,
    title: String,
    #[serde(default)]
    date: Option<String>,
}
