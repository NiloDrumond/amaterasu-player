//! Session storage: bearer sessions kept on this computer, keyed by Server
//! identity.

use amaterasu_sync::session::{normalize_address, Session, SessionStore};
use tempfile::TempDir;
use uuid::Uuid;

fn session(instance: &str, server: &str, token: &str) -> Session {
    Session {
        server: server.to_owned(),
        instance_id: instance.to_owned(),
        account_id: Uuid::from_u128(1),
        email: "me@example.com".to_owned(),
        session_id: token.to_owned(),
    }
}

#[test]
fn an_empty_store_has_no_sessions() {
    let dir = TempDir::new().unwrap();
    let store = SessionStore::at(dir.path());

    assert_eq!(store.latest().unwrap(), None);
    assert_eq!(store.for_instance("srv-a").unwrap(), None);
}

#[test]
fn a_saved_session_is_found_by_server_identity() {
    let dir = TempDir::new().unwrap();
    let store = SessionStore::at(dir.path());
    store
        .save(session("srv-a", "https://a.example", "tok-a"))
        .unwrap();

    let reopened = SessionStore::at(dir.path());

    assert_eq!(
        reopened.for_instance("srv-a").unwrap(),
        Some(session("srv-a", "https://a.example", "tok-a"))
    );
}

#[test]
fn signing_in_again_to_the_same_server_replaces_its_session() {
    let dir = TempDir::new().unwrap();
    let store = SessionStore::at(dir.path());
    store
        .save(session("srv-a", "https://a.example", "old"))
        .unwrap();
    store
        .save(session("srv-a", "https://a.lan", "new"))
        .unwrap();

    assert_eq!(
        store.for_instance("srv-a").unwrap().unwrap().session_id,
        "new"
    );
    assert_eq!(store.all().unwrap().len(), 1);
}

#[test]
fn sessions_for_several_servers_are_kept_and_the_last_one_is_latest() {
    let dir = TempDir::new().unwrap();
    let store = SessionStore::at(dir.path());
    store
        .save(session("srv-a", "https://a.example", "a"))
        .unwrap();
    store
        .save(session("srv-b", "https://b.example", "b"))
        .unwrap();

    assert_eq!(store.all().unwrap().len(), 2);
    assert_eq!(store.latest().unwrap().unwrap().instance_id, "srv-b");
    assert_eq!(
        store.for_instance("srv-a").unwrap().unwrap().session_id,
        "a"
    );
}

#[test]
fn a_session_is_found_by_address_or_instance_id() {
    let dir = TempDir::new().unwrap();
    let store = SessionStore::at(dir.path());
    store
        .save(session("srv-a", "https://a.example", "a"))
        .unwrap();

    assert!(store.find("https://a.example/").unwrap().is_some());
    assert!(store.find("a.example").unwrap().is_some());
    assert!(store.find("srv-a").unwrap().is_some());
    assert!(store.find("https://b.example").unwrap().is_none());
}

#[test]
fn removing_a_session_forgets_it() {
    let dir = TempDir::new().unwrap();
    let store = SessionStore::at(dir.path());
    store
        .save(session("srv-a", "https://a.example", "a"))
        .unwrap();

    store.remove("srv-a").unwrap();

    assert_eq!(store.for_instance("srv-a").unwrap(), None);
}

#[cfg(unix)]
#[test]
fn the_session_file_is_readable_by_its_owner_only() {
    use std::os::unix::fs::PermissionsExt;

    let dir = TempDir::new().unwrap();
    let store = SessionStore::at(dir.path());
    store
        .save(session("srv-a", "https://a.example", "a"))
        .unwrap();

    let mode = std::fs::metadata(store.path())
        .unwrap()
        .permissions()
        .mode();
    assert_eq!(mode & 0o777, 0o600);
}

#[test]
fn addresses_are_normalised() {
    assert_eq!(normalize_address("https://a.example/"), "https://a.example");
    assert_eq!(
        normalize_address("  http://localhost:3000  "),
        "http://localhost:3000"
    );
    assert_eq!(normalize_address("a.example"), "https://a.example");
}
