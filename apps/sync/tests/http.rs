//! The HTTP `ServerApi` against a stand-in Server on localhost that answers
//! with canned responses. The Card Listing body is the fixture the Server's
//! own DTO test serialises to, so the client reads what the endpoint sends.

use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};
use std::thread;

use amaterasu_sync::api::{ApiErrorKind, ListingRequest, ServerApi, ServerIdentity};
use amaterasu_sync::card::{Profile, SelectionEntry, SelectionKind};
use amaterasu_sync::http::HttpServer;
use amaterasu_sync::model::ModelName;
use amaterasu_sync::session::Session;
use uuid::Uuid;

const LISTING: &str = include_str!("fixtures/card-listing.json");

#[derive(Debug, Clone)]
struct Seen {
    method: String,
    target: String,
    headers: BTreeMap<String, String>,
    body: String,
}

struct Reply {
    status: u16,
    content_type: &'static str,
    body: Vec<u8>,
}

fn json(status: u16, body: &str) -> Reply {
    Reply {
        status,
        content_type: "application/json",
        body: body.as_bytes().to_vec(),
    }
}

/// A Server on localhost: every request is recorded and answered by `route`.
struct StandIn {
    address: String,
    seen: Arc<Mutex<Vec<Seen>>>,
}

impl StandIn {
    fn start(route: impl Fn(&Seen) -> Reply + Send + 'static) -> StandIn {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = seen.clone();
        thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { return };
                let Some(request) = read_request(&mut stream) else {
                    continue;
                };
                log.lock().unwrap().push(request.clone());
                let reply = route(&request);
                let head = format!(
                    "HTTP/1.1 {} X\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    reply.status,
                    reply.content_type,
                    reply.body.len()
                );
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(&reply.body);
            }
        });
        StandIn { address, seen }
    }

    fn seen(&self) -> Vec<Seen> {
        self.seen.lock().unwrap().clone()
    }

    fn session(&self) -> Session {
        Session {
            server: self.address.clone(),
            instance_id: "7d1f6a52-3c1e-4f0b-9a57-2b8e4c0d9e11".to_owned(),
            account_id: Uuid::from_u128(0xACC),
            email: "me@example.com".to_owned(),
            session_id: "sess-123".to_owned(),
        }
    }
}

fn read_request(stream: &mut std::net::TcpStream) -> Option<Seen> {
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    reader.read_line(&mut line).ok()?;
    let mut parts = line.split_whitespace();
    let method = parts.next()?.to_owned();
    let target = parts.next()?.to_owned();
    let mut headers = BTreeMap::new();
    loop {
        let mut header = String::new();
        reader.read_line(&mut header).ok()?;
        let header = header.trim_end();
        if header.is_empty() {
            break;
        }
        let (name, value) = header.split_once(':')?;
        headers.insert(name.to_ascii_lowercase(), value.trim().to_owned());
    }
    let length: usize = headers
        .get("content-length")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let mut body = vec![0; length];
    reader.read_exact(&mut body).ok()?;
    Some(Seen {
        method,
        target,
        headers,
        body: String::from_utf8(body).ok()?,
    })
}

fn request() -> ListingRequest {
    ListingRequest {
        profile: Profile::Mp3_320,
        model: ModelName::EchoNano,
        selection: vec![
            SelectionEntry {
                kind: SelectionKind::Collection,
                id: Some(Uuid::from_u128(9)),
            },
            SelectionEntry {
                kind: SelectionKind::Favorites,
                id: None,
            },
        ],
    }
}

#[test]
fn card_listing_posts_the_selection_with_the_bearer_session() {
    let server = StandIn::start(|_| json(200, LISTING));
    let api = HttpServer::signed_in(&server.session()).unwrap();

    api.card_listing(&request()).unwrap();

    let seen = server.seen();
    assert_eq!(seen[0].method, "POST");
    assert_eq!(seen[0].target, "/api/card-listing");
    assert_eq!(seen[0].headers["authorization"], "Bearer sess-123");
    let body: serde_json::Value = serde_json::from_str(&seen[0].body).unwrap();
    assert_eq!(
        body,
        serde_json::json!({
            "profile": "mp3-320",
            "model": "echo-nano",
            "selection": [
                { "kind": "collection", "id": "00000000-0000-0000-0000-000000000009" },
                { "kind": "favorites" }
            ]
        })
    );
}

#[test]
fn card_listing_reads_the_endpoints_response() {
    let server = StandIn::start(|_| json(200, LISTING));
    let api = HttpServer::signed_in(&server.session()).unwrap();

    let listing = api.card_listing(&request()).unwrap();

    assert!(!api.session_expired());
    assert_eq!(listing.instance_id, "7d1f6a52-3c1e-4f0b-9a57-2b8e4c0d9e11");
    assert_eq!(listing.tracks.len(), 2);
    assert_eq!(listing.tracks[0].artist.as_deref(), Some("Artist"));
    assert_eq!(listing.tracks[1].artist, None);
    assert_eq!(listing.tracks[1].title.as_deref(), Some("Two"));
    assert_eq!(listing.tracks[0].entries, vec![0, 1]);
    assert_eq!(listing.tracks[0].estimated_bytes, 8_000_000);
    assert_eq!(
        listing.playlists[0].track_ids,
        vec![Uuid::from_u128(2), Uuid::from_u128(1)]
    );
    assert_eq!(
        listing.missing_entries[1],
        SelectionEntry {
            kind: SelectionKind::Favorites,
            id: None
        }
    );
}

#[test]
fn identity_comes_from_the_stored_session_without_a_request() {
    let server = StandIn::start(|_| json(500, "{}"));
    let session = server.session();
    let api = HttpServer::signed_in(&session).unwrap();

    assert_eq!(
        api.identity().unwrap(),
        ServerIdentity {
            instance_id: session.instance_id,
            account_id: session.account_id,
        }
    );
    assert!(server.seen().is_empty());
}

#[test]
fn download_streams_the_profile_into_the_writer() {
    let server = StandIn::start(|_| Reply {
        status: 200,
        content_type: "audio/mpeg",
        body: b"ID3 bytes".to_vec(),
    });
    let api = HttpServer::signed_in(&server.session()).unwrap();
    let mut out = Vec::new();

    api.download(Uuid::from_u128(1), Profile::Mp3_320, &mut out)
        .unwrap();

    assert_eq!(out, b"ID3 bytes");
    let seen = server.seen();
    assert_eq!(
        seen[0].target,
        "/api/tracks/00000000-0000-0000-0000-000000000001/download?profile=mp3-320"
    );
    assert_eq!(seen[0].headers["authorization"], "Bearer sess-123");
}

fn download_error(status: u16) -> amaterasu_sync::api::ApiError {
    let server = StandIn::start(move |_| json(status, r#"{"error":"nope"}"#));
    let api = HttpServer::signed_in(&server.session()).unwrap();
    api.download(Uuid::from_u128(1), Profile::Mp3_320, &mut Vec::new())
        .unwrap_err()
}

#[test]
fn statuses_map_to_what_the_engine_does_next() {
    assert_eq!(download_error(404).kind, ApiErrorKind::NotFound);
    assert_eq!(download_error(401).kind, ApiErrorKind::Unauthorized);
    assert_eq!(download_error(503).kind, ApiErrorKind::Transient);
    assert_eq!(download_error(500).kind, ApiErrorKind::Transient);
    assert_eq!(download_error(429).kind, ApiErrorKind::Transient);
    assert_eq!(download_error(400).kind, ApiErrorKind::Permanent);
}

#[test]
fn an_expired_session_asks_to_sign_in_again() {
    let server = StandIn::start(|_| json(401, r#"{"error":"Unauthorized"}"#));
    let api = HttpServer::signed_in(&server.session()).unwrap();

    let err = api.card_listing(&request()).unwrap_err();

    assert_eq!(err.kind, ApiErrorKind::Unauthorized);
    assert!(api.session_expired());
    assert!(
        err.message.contains("sign in again"),
        "message: {}",
        err.message
    );
    assert!(err.message.contains(&format!("login {}", server.address)));
}

#[test]
fn a_server_error_message_is_passed_on() {
    let server = StandIn::start(|_| json(400, r#"{"error":"unsupported Card profile: x"}"#));
    let api = HttpServer::signed_in(&server.session()).unwrap();

    let err = api.card_listing(&request()).unwrap_err();

    assert_eq!(err.kind, ApiErrorKind::Permanent);
    assert!(err.message.contains("unsupported Card profile: x"));
}

#[test]
fn an_unreachable_server_is_transient() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    drop(listener);
    let mut session = StandIn::start(|_| json(200, "{}")).session();
    session.server = address;
    let api = HttpServer::signed_in(&session).unwrap();

    let err = api.card_listing(&request()).unwrap_err();

    assert_eq!(err.kind, ApiErrorKind::Transient);
}

#[test]
fn sign_in_asks_for_the_session_in_the_body() {
    let server = StandIn::start(|seen| match seen.target.as_str() {
        "/api/server" => json(
            200,
            r#"{"product":"amaterasu","instanceId":"7d1f6a52-3c1e-4f0b-9a57-2b8e4c0d9e11","version":"1.2.3"}"#,
        ),
        "/api/auth/sign-in" => json(200, r#"{"sessionId":"fresh"}"#),
        "/api/auth/me" => json(
            200,
            r#"{"id":"00000000-0000-0000-0000-000000000acc","name":"Me","email":"me@example.com","role":"user","preferences":{}}"#,
        ),
        _ => json(404, "{}"),
    });

    let session = HttpServer::sign_in(&server.address, "me@example.com", "secret!").unwrap();

    assert_eq!(
        session,
        Session {
            server: server.address.clone(),
            instance_id: "7d1f6a52-3c1e-4f0b-9a57-2b8e4c0d9e11".to_owned(),
            account_id: Uuid::from_u128(0xACC),
            email: "me@example.com".to_owned(),
            session_id: "fresh".to_owned(),
        }
    );
    let seen = server.seen();
    let sign_in = seen
        .iter()
        .find(|s| s.target == "/api/auth/sign-in")
        .unwrap();
    let body: serde_json::Value = serde_json::from_str(&sign_in.body).unwrap();
    assert_eq!(
        body,
        serde_json::json!({ "email": "me@example.com", "password": "secret!", "client": "app" })
    );
    let me = seen.iter().find(|s| s.target == "/api/auth/me").unwrap();
    assert_eq!(me.headers["authorization"], "Bearer fresh");
}

#[test]
fn sign_in_refuses_an_address_that_is_not_an_amaterasu_server() {
    let server = StandIn::start(|_| json(200, r#"{"product":"something-else"}"#));

    let err = HttpServer::sign_in(&server.address, "me@example.com", "secret!").unwrap_err();

    assert!(err.message.contains("not an Amaterasu Server"), "{}", err);
}

#[test]
fn wrong_credentials_say_so() {
    let server = StandIn::start(|seen| match seen.target.as_str() {
        "/api/server" => json(
            200,
            r#"{"product":"amaterasu","instanceId":"7d1f6a52-3c1e-4f0b-9a57-2b8e4c0d9e11","version":"1"}"#,
        ),
        _ => json(401, r#"{"error":"Wrong email or password"}"#),
    });

    let err = HttpServer::sign_in(&server.address, "me@example.com", "bad-pass").unwrap_err();

    assert!(err.message.contains("Wrong email or password"), "{}", err);
}

#[test]
fn library_lookups_read_the_existing_endpoints() {
    let server = StandIn::start(|seen| {
        let path = seen.target.split('?').next().unwrap();
        match path {
            "/api/collections" => json(
                200,
                r#"[{"id":"00000000-0000-0000-0000-0000000000c1","name":"Echo Nano","filterDefinition":{},"createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z"}]"#,
            ),
            "/api/playlists" => json(
                200,
                r#"{"data":[{"id":"00000000-0000-0000-0000-0000000000a1","name":"Road Trip","trackCount":3,"totalDurationMs":1,"createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z","playlistType":"manual","filterDefinition":null,"playCount":0}],"total":1,"limit":100,"offset":0}"#,
            ),
            "/api/albums/search" => json(
                200,
                r#"[{"id":"00000000-0000-0000-0000-0000000000b1","title":"Album","sortTitle":"Album","artistId":null,"date":"2001-05-01","coverPath":null,"coverUrl":null,"lockedAt":null,"approved":true,"aliases":[]}]"#,
            ),
            "/api/artists" => json(
                200,
                r#"{"data":[{"id":"00000000-0000-0000-0000-0000000000d1","name":"Artist","albumCount":1,"trackCount":10,"playCount":0}],"total":1,"limit":100,"offset":0}"#,
            ),
            _ => json(404, "{}"),
        }
    });
    let api = HttpServer::signed_in(&server.session()).unwrap();

    let collections = api.candidates(SelectionKind::Collection, "echo").unwrap();
    let playlists = api.candidates(SelectionKind::Playlist, "road").unwrap();
    let albums = api.candidates(SelectionKind::Album, "album").unwrap();
    let artists = api.candidates(SelectionKind::Artist, "artist").unwrap();

    assert_eq!(collections[0].name, "Echo Nano");
    assert_eq!(collections[0].id, Uuid::from_u128(0xC1));
    assert_eq!(playlists[0].name, "Road Trip");
    assert_eq!(albums[0].name, "Album");
    assert_eq!(albums[0].detail.as_deref(), Some("2001"));
    assert_eq!(artists[0].id, Uuid::from_u128(0xD1));
    let targets: Vec<String> = server.seen().into_iter().map(|s| s.target).collect();
    assert!(targets.contains(&"/api/playlists?q=road&limit=100".to_owned()));
    assert!(targets.contains(&"/api/albums/search?q=album&limit=100".to_owned()));
    assert!(targets.contains(&"/api/artists?q=artist&limit=100".to_owned()));
}

#[test]
fn an_entry_is_named_by_its_current_name_or_none_when_gone() {
    let server = StandIn::start(|seen| match seen.target.as_str() {
        "/api/playlists/00000000-0000-0000-0000-0000000000a1" => json(
            200,
            r#"{"id":"00000000-0000-0000-0000-0000000000a1","name":"Renamed Trip","trackCount":3,"totalDurationMs":1,"createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z","playlistType":"manual","filterDefinition":null,"playCount":0}"#,
        ),
        "/api/albums/00000000-0000-0000-0000-0000000000b1" => json(
            200,
            r#"{"id":"00000000-0000-0000-0000-0000000000b1","title":"Album","artist":{"id":"00000000-0000-0000-0000-0000000000d1","name":"Artist"},"date":null,"coverUrl":null,"trackCount":1,"totalDurationMs":1,"playCount":0,"createdAt":"2026-01-01T00:00:00Z"}"#,
        ),
        _ => json(404, r#"{"error":"Resource not found"}"#),
    });
    let api = HttpServer::signed_in(&server.session()).unwrap();
    let entry = |kind, n| SelectionEntry {
        kind,
        id: Some(Uuid::from_u128(n)),
    };

    assert_eq!(
        api.name_of(&entry(SelectionKind::Playlist, 0xA1)).unwrap(),
        Some("Renamed Trip".to_owned())
    );
    assert_eq!(
        api.name_of(&entry(SelectionKind::Album, 0xB1)).unwrap(),
        Some("Album".to_owned())
    );
    assert_eq!(
        api.name_of(&entry(SelectionKind::Collection, 0xC9))
            .unwrap(),
        None
    );
}
