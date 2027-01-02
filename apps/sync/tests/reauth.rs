//! Signing in again when a session has expired (spec, user story 3): an
//! interactive terminal is offered a fresh sign-in and the command runs
//! again; anything else gets the error.

use std::cell::{Cell, RefCell};

use amaterasu_sync::app::with_session;
use amaterasu_sync::session::Session;
use uuid::Uuid;

fn session(token: &str) -> Session {
    Session {
        server: "https://music.example".to_owned(),
        instance_id: "srv-a".to_owned(),
        account_id: Uuid::from_u128(1),
        email: "me@example.com".to_owned(),
        session_id: token.to_owned(),
    }
}

/// A stand-in Server: only the token it was connected with matters, and
/// whether the last call it served was refused for an expired session.
struct Api {
    token: String,
    expired: Cell<bool>,
}

fn connect(session: &Session) -> Result<Api, String> {
    Ok(Api {
        token: session.session_id.clone(),
        expired: Cell::new(false),
    })
}

/// A command that only works with the token "fresh".
fn command(api: &Api) -> Result<&'static str, String> {
    if api.token == "fresh" {
        Ok("done")
    } else {
        api.expired.set(true);
        Err("the session for https://music.example has expired".to_owned())
    }
}

#[test]
fn an_interactive_terminal_signs_in_again_and_retries() {
    let asked = RefCell::new(Vec::new());
    let mut again = |old: &Session| {
        asked.borrow_mut().push(old.session_id.clone());
        Ok(Some(session("fresh")))
    };

    let result = with_session(
        session("stale"),
        connect,
        |api: &Api| api.expired.get(),
        Some(&mut again),
        command,
    );

    assert_eq!(result, Ok("done"));
    assert_eq!(*asked.borrow(), ["stale"]);
}

#[test]
fn without_a_terminal_the_expired_session_is_the_error() {
    let result = with_session(
        session("stale"),
        connect,
        |api: &Api| api.expired.get(),
        None,
        command,
    );

    assert_eq!(
        result,
        Err("the session for https://music.example has expired".to_owned())
    );
}

#[test]
fn declining_to_sign_in_again_keeps_the_error() {
    let mut again = |_: &Session| Ok(None);

    let result = with_session(
        session("stale"),
        connect,
        |api: &Api| api.expired.get(),
        Some(&mut again),
        command,
    );

    assert_eq!(
        result,
        Err("the session for https://music.example has expired".to_owned())
    );
}

#[test]
fn other_errors_do_not_ask_to_sign_in() {
    let asked = Cell::new(false);
    let mut again = |_: &Session| {
        asked.set(true);
        Ok(Some(session("fresh")))
    };

    let result: Result<(), String> = with_session(
        session("stale"),
        connect,
        |api: &Api| api.expired.get(),
        Some(&mut again),
        |_| Err("disk full".to_owned()),
    );

    assert_eq!(result, Err("disk full".to_owned()));
    assert!(!asked.get());
}
