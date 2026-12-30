//! The commands: each one reads the Card and the stored sessions, talks to
//! the Server, and prints what happened. `main` only parses and calls [`run`].

use std::io::{self, BufRead, IsTerminal, Write};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use crate::api::{ApiError, ListingRequest, ServerApi};
use crate::card::{Card, CardBinding, SelectionEntry, SelectionKind};
use crate::cli::{kind_name, Cli, Command, SelectCommand, Target};
use crate::engine::{sync, Progress, Report, SyncError, SyncOptions};
use crate::http::{Candidate, HttpServer};
use crate::plan::{Action, Budget};
use crate::selection::{entry_totals, format_bytes, label, largest_entries_text, pick};
use crate::session::{Session, SessionStore};

/// Exit status when a command did not do (all of) its job.
pub const FAILED: i32 = 1;

/// Why a command stopped: the message to print.
type Failure = String;

/// Run a parsed command line; returns the exit status.
pub fn run(cli: Cli) -> i32 {
    let out = &mut io::stdout().lock();
    match dispatch(cli, out) {
        Ok(status) => status,
        Err(message) => {
            let _ = out.flush();
            eprintln!("error: {message}");
            FAILED
        }
    }
}

fn dispatch(cli: Cli, out: &mut dyn Write) -> Result<i32, Failure> {
    let store = SessionStore::default_location().map_err(|e| format!("config directory: {e}"))?;
    let card = Card::open(&cli.card);
    match cli.command {
        Command::Login {
            server,
            email,
            password_stdin,
        } => login(&store, &server, email, password_stdin, out),
        Command::Init {
            model,
            profile,
            server,
        } => {
            let session = match &server {
                Some(server) => store.find(server).map_err(io_failure)?.ok_or_else(|| {
                    format!("not signed in to {server}: run `amaterasu-sync login {server}`")
                })?,
                None => store.latest().map_err(io_failure)?.ok_or_else(|| {
                    "not signed in: run `amaterasu-sync login <server address>` first".to_owned()
                })?,
            };
            init(&card, &session, model.as_str(), profile.as_str(), out)
        }
        Command::Select(command) => {
            let (binding, session) = bound(&card, &store, false)?;
            signed_in(&store, session, |api| match &command {
                SelectCommand::Add(target) => select_add(&card, api, target, out),
                SelectCommand::Remove(target) => select_remove(&card, api, target, out),
                SelectCommand::List => select_list(&card, &binding, api, out),
            })
        }
        Command::Sync {
            dry_run,
            concurrency,
            adopt,
            profile,
        } => {
            let (_, session) = bound(&card, &store, adopt)?;
            let options = SyncOptions {
                dry_run,
                concurrency: usize::from(concurrency),
                profile: profile.map(|p| p.as_str().to_owned()),
                adopt,
                ..SyncOptions::default()
            };
            signed_in(&store, session, |api| {
                run_sync(&card, api, options.clone(), out)
            })
        }
        Command::Status => status(&card, &store, out),
    }
}

fn io_failure(e: io::Error) -> Failure {
    e.to_string()
}

fn api_failure(e: ApiError) -> Failure {
    e.message
}

fn write_failure(e: io::Error) -> Failure {
    format!("could not print: {e}")
}

/// Run `command` against the Server with `session`, offering to sign in
/// again on an interactive terminal if the session turns out expired.
fn signed_in<T>(
    store: &SessionStore,
    session: Session,
    command: impl FnMut(&HttpServer) -> Result<T, Failure>,
) -> Result<T, Failure> {
    let interactive = io::stdin().is_terminal() && io::stderr().is_terminal();
    let mut again = |old: &Session| sign_in_again(store, old);
    with_session(
        session,
        |s| HttpServer::signed_in(s).map_err(api_failure),
        HttpServer::session_expired,
        interactive.then_some(&mut again as SignInAgain),
        command,
    )
}

/// Asks for a fresh session in place of an expired one; `Ok(None)` when the
/// user declines.
pub type SignInAgain<'a> = &'a mut dyn FnMut(&Session) -> Result<Option<Session>, Failure>;

/// Run `command` connected with `session`. If it fails because the Server
/// refused the session (`expired`) and `sign_in_again` is given (an
/// interactive terminal), that is asked for a new session, and `command`
/// runs once more with it. Declining (`Ok(None)`) keeps the first error.
pub fn with_session<A, T>(
    session: Session,
    connect: impl Fn(&Session) -> Result<A, Failure>,
    expired: impl Fn(&A) -> bool,
    sign_in_again: Option<SignInAgain>,
    mut command: impl FnMut(&A) -> Result<T, Failure>,
) -> Result<T, Failure> {
    let api = connect(&session)?;
    let error = match command(&api) {
        Ok(done) => return Ok(done),
        Err(error) => error,
    };
    let Some(sign_in_again) = sign_in_again.filter(|_| expired(&api)) else {
        return Err(error);
    };
    match sign_in_again(&session)? {
        Some(fresh) => command(&connect(&fresh)?),
        None => Err(error),
    }
}

/// Ask on the terminal to sign in to `old`'s Server again as the same
/// Account; keep the new session.
fn sign_in_again(store: &SessionStore, old: &Session) -> Result<Option<Session>, Failure> {
    eprint!(
        "The session for {} has expired or was revoked. Sign in again as {}? [Y/n] ",
        old.server, old.email
    );
    let mut answer = String::new();
    io::stdin()
        .lock()
        .read_line(&mut answer)
        .map_err(io_failure)?;
    if !matches!(
        answer.trim().to_ascii_lowercase().as_str(),
        "" | "y" | "yes"
    ) {
        return Ok(None);
    }
    let password = rpassword::prompt_password("Password: ").map_err(|e| e.to_string())?;
    let fresh = HttpServer::sign_in(&old.server, &old.email, &password).map_err(api_failure)?;
    store.save(fresh.clone()).map_err(io_failure)?;
    eprintln!("Signed in again as {}.", fresh.email);
    Ok(Some(fresh))
}

/// The Card's binding and the stored session for its Server. With `adopt`,
/// a Card bound to a Server this computer is not signed in to falls back to
/// the latest session (the engine then rebinds it).
fn bound(
    card: &Card,
    store: &SessionStore,
    adopt: bool,
) -> Result<(CardBinding, Session), Failure> {
    let binding = card.binding().map_err(io_failure)?.ok_or_else(|| {
        format!(
            "{} is not a Card yet: run `amaterasu-sync init --model echo-nano` there",
            card.root().display()
        )
    })?;
    if let Some(session) = store
        .for_instance(&binding.instance_id)
        .map_err(io_failure)?
    {
        return Ok((binding, session));
    }
    if adopt {
        if let Some(session) = store.latest().map_err(io_failure)? {
            return Ok((binding, session));
        }
    }
    Err(format!(
        "not signed in to the Server this Card belongs to (instance {}): run `amaterasu-sync login <its address>`",
        binding.instance_id
    ))
}

fn login(
    store: &SessionStore,
    server: &str,
    email: Option<String>,
    password_stdin: bool,
    out: &mut dyn Write,
) -> Result<i32, Failure> {
    let stdin = io::stdin();
    let mut lines = stdin.lock().lines();
    let mut next_line = |prompt: &str| -> Result<String, Failure> {
        if !prompt.is_empty() {
            eprint!("{prompt}");
        }
        match lines.next() {
            Some(Ok(line)) => Ok(line.trim_end_matches(['\r', '\n']).to_owned()),
            Some(Err(e)) => Err(e.to_string()),
            None => Err("no input".to_owned()),
        }
    };
    let email = match email {
        Some(email) => email,
        None => next_line("Email: ")?.trim().to_owned(),
    };
    let password = if password_stdin || !io::stdin().is_terminal() {
        next_line("")?
    } else {
        rpassword::prompt_password("Password: ").map_err(|e| e.to_string())?
    };

    let session = HttpServer::sign_in(server, &email, &password).map_err(api_failure)?;
    store.save(session.clone()).map_err(io_failure)?;
    writeln!(
        out,
        "Signed in to {} as {} (Server {}). The session is kept in {}.",
        session.server,
        session.email,
        session.instance_id,
        store.path().display()
    )
    .map_err(write_failure)?;
    Ok(0)
}

fn init(
    card: &Card,
    session: &Session,
    model: &str,
    profile: &str,
    out: &mut dyn Write,
) -> Result<i32, Failure> {
    if !card.root().is_dir() {
        return Err(format!("{} is not a directory", card.root().display()));
    }
    let binding = CardBinding::new(&session.instance_id, session.account_id, model, profile);
    card.init(&binding).map_err(io_failure)?;
    writeln!(
        out,
        "{} is now a Card (model {model}, profile {profile}) for {} on {}. Add to its selection with `amaterasu-sync select add`.",
        card.root().display(),
        session.email,
        session.server
    )
    .map_err(write_failure)?;
    Ok(0)
}

/// The selection entry a typed target means, resolved through the library.
fn resolve(api: &HttpServer, target: &Target) -> Result<(SelectionEntry, String), Failure> {
    target.validate()?;
    if target.kind == SelectionKind::Favorites {
        return Ok((
            SelectionEntry {
                kind: SelectionKind::Favorites,
                id: None,
            },
            "your favourites".to_owned(),
        ));
    }
    if let Some(id) = target.id {
        let entry = SelectionEntry {
            kind: target.kind,
            id: Some(id),
        };
        let name = api
            .name_of(&entry)
            .map_err(api_failure)?
            .ok_or_else(|| format!("no {} with id {id}", kind_name(target.kind)))?;
        return Ok((entry, name));
    }
    let name = target.name.as_deref().unwrap_or_default();
    let found = pick(
        target.kind,
        name,
        api.candidates(target.kind, name).map_err(api_failure)?,
    )?;
    Ok((
        SelectionEntry {
            kind: target.kind,
            id: Some(found.id),
        },
        label(&found),
    ))
}

fn describe(entry: &SelectionEntry, name: &str) -> String {
    match entry.id {
        Some(id) => format!("{} {name:?} ({id})", kind_name(entry.kind)),
        None => name.to_owned(),
    }
}

fn select_add(
    card: &Card,
    api: &HttpServer,
    target: &Target,
    out: &mut dyn Write,
) -> Result<i32, Failure> {
    let (entry, name) = resolve(api, target)?;
    let added = card.add_to_selection(entry.clone()).map_err(io_failure)?;
    let what = describe(&entry, &name);
    if added {
        writeln!(out, "Added {what} to the Card Selection.")
    } else {
        writeln!(out, "{what} is already in the Card Selection.")
    }
    .map_err(write_failure)?;
    Ok(0)
}

fn select_remove(
    card: &Card,
    api: &HttpServer,
    target: &Target,
    out: &mut dyn Write,
) -> Result<i32, Failure> {
    target.validate()?;
    let entry = match (target.kind, target.id, target.name.as_deref()) {
        (SelectionKind::Favorites, _, _) => SelectionEntry {
            kind: SelectionKind::Favorites,
            id: None,
        },
        (kind, Some(id), _) => SelectionEntry { kind, id: Some(id) },
        (kind, None, name) => {
            // Match against what is selected, by its current name, so an
            // entry renamed on the Server can still be removed by that name.
            let mut candidates = Vec::new();
            for entry in card.selection().map_err(io_failure)?.entries {
                if entry.kind != kind {
                    continue;
                }
                let (Some(id), Some(name)) = (entry.id, api.name_of(&entry).map_err(api_failure)?)
                else {
                    continue;
                };
                candidates.push(Candidate {
                    id,
                    name,
                    detail: None,
                });
            }
            let found = pick(kind, name.unwrap_or_default(), candidates)
                .map_err(|e| format!("{e} in the Card Selection"))?;
            SelectionEntry {
                kind,
                id: Some(found.id),
            }
        }
    };
    if card.remove_from_selection(&entry).map_err(io_failure)? {
        writeln!(
            out,
            "Removed {} from the Card Selection; the next sync takes its tracks off the Card.",
            describe_bare(&entry)
        )
    } else {
        writeln!(
            out,
            "{} is not in the Card Selection.",
            describe_bare(&entry)
        )
    }
    .map_err(write_failure)?;
    Ok(0)
}

fn describe_bare(entry: &SelectionEntry) -> String {
    match entry.id {
        Some(id) => format!("{} {id}", kind_name(entry.kind)),
        None => "favorites".to_owned(),
    }
}

fn select_list(
    card: &Card,
    binding: &CardBinding,
    api: &HttpServer,
    out: &mut dyn Write,
) -> Result<i32, Failure> {
    let entries = card.selection().map_err(io_failure)?.entries;
    if entries.is_empty() {
        writeln!(
            out,
            "The Card Selection is empty: add to it with `amaterasu-sync select add`."
        )
        .map_err(write_failure)?;
        return Ok(0);
    }
    let listing = api
        .card_listing(&ListingRequest {
            profile: binding.profile.clone(),
            model: binding.model.clone(),
            selection: entries.clone(),
        })
        .map_err(api_failure)?;
    let totals = entry_totals(&listing, entries.len());

    let mut rows = Vec::new();
    for (entry, total) in entries.iter().zip(&totals) {
        let missing = listing.missing_entries.contains(entry);
        let name = if missing {
            "(gone from the Server)".to_owned()
        } else {
            api.name_of(entry)
                .map_err(api_failure)?
                .unwrap_or_else(|| "(gone from the Server)".to_owned())
        };
        rows.push([
            kind_name(entry.kind).to_owned(),
            name,
            total.tracks.to_string(),
            format_bytes(total.bytes),
            format_bytes(total.only_here_bytes),
            entry.id.map(|id| id.to_string()).unwrap_or_default(),
        ]);
    }
    print_table(
        out,
        ["KIND", "NAME", "TRACKS", "SIZE", "ONLY HERE", "ID"],
        &rows,
        &[2, 3, 4],
    )?;

    let total_bytes: u64 = listing.tracks.iter().map(|t| t.estimated_bytes).sum();
    let limit = binding
        .player_model()
        .map(|m| format!(" of {}'s {}", m.name, m.track_limit))
        .unwrap_or_default();
    writeln!(
        out,
        "\n{} distinct tracks{limit}, about {} in {}.",
        listing.tracks.len(),
        format_bytes(total_bytes),
        listing.profile
    )
    .map_err(write_failure)?;
    warn_missing(out, &listing.missing_entries)?;
    Ok(0)
}

/// Print rows under a header, columns padded; `right` columns align right.
fn print_table<const N: usize>(
    out: &mut dyn Write,
    header: [&str; N],
    rows: &[[String; N]],
    right: &[usize],
) -> Result<(), Failure> {
    let mut widths = header.map(|h| h.chars().count());
    for row in rows {
        for (w, cell) in widths.iter_mut().zip(row) {
            *w = (*w).max(cell.chars().count());
        }
    }
    let line = |cells: Vec<&str>| {
        cells
            .iter()
            .enumerate()
            .map(|(i, c)| {
                if right.contains(&i) {
                    format!("{c:>w$}", w = widths[i])
                } else {
                    format!("{c:<w$}", w = widths[i])
                }
            })
            .collect::<Vec<_>>()
            .join("  ")
            .trim_end()
            .to_owned()
    };
    writeln!(out, "{}", line(header.to_vec())).map_err(write_failure)?;
    for row in rows {
        writeln!(out, "{}", line(row.iter().map(String::as_str).collect()))
            .map_err(write_failure)?;
    }
    Ok(())
}

fn warn_missing(out: &mut dyn Write, missing: &[SelectionEntry]) -> Result<(), Failure> {
    for entry in missing {
        writeln!(
            out,
            "warning: {} no longer exists on the Server (or is not yours); its tracks leave the Card. Remove it with `amaterasu-sync select remove {} --id {}`.",
            describe_bare(entry),
            kind_name(entry.kind),
            entry.id.map(|id| id.to_string()).unwrap_or_default()
        )
        .map_err(write_failure)?;
    }
    Ok(())
}

fn run_sync(
    card: &Card,
    api: &HttpServer,
    options: SyncOptions,
    out: &mut dyn Write,
) -> Result<i32, Failure> {
    let ticker = Ticker::new();
    let progress = |p: &Progress| ticker.tick(p);
    let options = SyncOptions {
        progress: (!options.dry_run).then_some(&progress as &(dyn Fn(&Progress) + Sync)),
        ..options
    };
    let result = sync(api, card, &options);
    ticker.finish();
    match result {
        Ok(report) => {
            if report.dry_run {
                print_plan(card, &report, out)?;
            } else {
                print_summary(&report, out)?;
            }
            Ok(if report.has_failures() { FAILED } else { 0 })
        }
        Err(SyncError::OverBudget(overage)) => {
            let mut message = format!("refusing to sync, nothing was written: {overage}");
            if let Ok(lines) = largest_entry_lines(card, api, &options) {
                message.push_str(&lines);
            }
            Err(message)
        }
        Err(e @ SyncError::ForeignCard { .. }) => Err(format!(
            "{e}. Run with --adopt to take the Card over (its files from the other library are then deleted)."
        )),
        Err(e) => Err(e.to_string()),
    }
}

/// The largest selection entries, for an over-budget message. Asks for the
/// listing again: the refusal does not carry it.
fn largest_entry_lines(card: &Card, api: &HttpServer, options: &SyncOptions) -> Result<String, ()> {
    let binding = card.binding().ok().flatten().ok_or(())?;
    let entries = card.selection().map_err(drop)?.entries;
    let listing = api
        .card_listing(&ListingRequest {
            profile: options.profile.clone().unwrap_or(binding.profile),
            model: binding.model,
            selection: entries.clone(),
        })
        .map_err(drop)?;
    let name_of = |entry: &SelectionEntry| api.name_of(entry).ok().flatten();
    Ok(format!(
        "\n{}",
        largest_entries_text(&listing, &entries, name_of, 5)
    ))
}

fn print_plan(card: &Card, report: &Report, out: &mut dyn Write) -> Result<(), Failure> {
    let mut counts = [0usize; 6];
    for action in &report.plan.actions {
        let line = match action {
            Action::Add {
                path,
                estimated_bytes,
                ..
            } => {
                counts[0] += 1;
                format!("add      {path} (~{})", format_bytes(*estimated_bytes))
            }
            Action::Replace {
                path,
                old_path,
                estimated_bytes,
                ..
            } => {
                counts[1] += 1;
                if path == old_path {
                    format!("replace  {path} (~{})", format_bytes(*estimated_bytes))
                } else {
                    format!(
                        "replace  {old_path} -> {path} (~{})",
                        format_bytes(*estimated_bytes)
                    )
                }
            }
            Action::Move { from, to, .. } => {
                counts[2] += 1;
                format!("move     {from} -> {to}")
            }
            Action::Delete { path, .. } => {
                counts[3] += 1;
                format!("delete   {path}")
            }
            Action::WritePlaylist {
                path, track_ids, ..
            } => {
                counts[4] += 1;
                format!("playlist {path} ({} entries)", track_ids.len())
            }
            Action::DeletePlaylist { path, .. } => {
                counts[5] += 1;
                format!("delete   {path}")
            }
        };
        writeln!(out, "{line}").map_err(write_failure)?;
    }
    writeln!(
        out,
        "\nDry run on {}: {} to add, {} to replace, {} to move, {} to delete; {} playlists to write, {} to delete.",
        card.root().display(),
        counts[0],
        counts[1],
        counts[2],
        counts[3],
        counts[4],
        counts[5]
    )
    .map_err(write_failure)?;
    print_budget(&report.plan.budget, out)?;
    match report.plan.budget.check() {
        Ok(()) => writeln!(out, "It fits. Run without --dry-run to sync."),
        Err(overage) => writeln!(out, "A sync would refuse: {overage}."),
    }
    .map_err(write_failure)?;
    warn_missing(out, &report.missing_entries)?;
    warn_long_playlists(report, out)?;
    Ok(())
}

fn print_budget(budget: &Budget, out: &mut dyn Write) -> Result<(), Failure> {
    writeln!(
        out,
        "Tracks: {} of {}'s limit of {}.\nSpace: {} to write, {} freed, {} usable ({} free, {} kept as margin).",
        budget.final_track_count,
        budget.model,
        budget.track_limit,
        format_bytes(budget.bytes_to_write),
        format_bytes(budget.bytes_freed),
        format_bytes(budget.usable_space()),
        format_bytes(budget.free_space),
        format_bytes(budget.safety_margin)
    )
    .map_err(write_failure)
}

fn warn_long_playlists(report: &Report, out: &mut dyn Write) -> Result<(), Failure> {
    for long in &report.long_playlists {
        writeln!(
            out,
            "warning: playlist {:?} has {} entries; the player reads only {}.",
            long.name, long.entries, long.limit
        )
        .map_err(write_failure)?;
    }
    Ok(())
}

/// The end-of-sync summary (spec, user story 41).
pub fn print_summary(report: &Report, out: &mut dyn Write) -> Result<(), Failure> {
    let w = |out: &mut dyn Write, text: String| writeln!(out, "{text}").map_err(write_failure);
    w(
        out,
        format!(
            "Added {}, replaced {}, moved {}, deleted {}; {} failed, {} skipped as missing on the Server. {} written.",
            report.added,
            report.replaced,
            report.moved,
            report.deleted,
            report.failed.len(),
            report.skipped.len(),
            format_bytes(report.bytes_written)
        ),
    )?;
    w(
        out,
        format!(
            "Playlists: {} written, {} deleted, {} failed.",
            report.playlists_written,
            report.playlists_deleted,
            report.failed_playlists.len()
        ),
    )?;
    for issue in &report.failed {
        w(out, format!("failed:  {} ({})", issue.path, issue.reason))?;
    }
    for issue in &report.skipped {
        w(out, format!("skipped: {} ({})", issue.path, issue.reason))?;
    }
    for issue in &report.failed_playlists {
        w(
            out,
            format!("failed:  playlist {} ({})", issue.path, issue.reason),
        )?;
    }
    if !report.omitted.is_empty() {
        w(
            out,
            format!(
                "{} playlist entries were left out because their tracks are not on the Card; the next sync adds them once the tracks land.",
                report.omitted.len()
            ),
        )?;
    }
    warn_missing(out, &report.missing_entries)?;
    warn_long_playlists(report, out)?;
    Ok(())
}

fn status(card: &Card, store: &SessionStore, out: &mut dyn Write) -> Result<i32, Failure> {
    let w = |out: &mut dyn Write, text: String| writeln!(out, "{text}").map_err(write_failure);
    let Some(binding) = card.binding().map_err(io_failure)? else {
        w(
            out,
            format!(
                "{} is not a Card: run `amaterasu-sync init --model echo-nano` there.",
                card.root().display()
            ),
        )?;
        return Ok(FAILED);
    };
    w(out, format!("Card:      {}", card.root().display()))?;
    w(
        out,
        format!(
            "Bound to:  Server {} / Account {}",
            binding.instance_id, binding.account_id
        ),
    )?;
    match store
        .for_instance(&binding.instance_id)
        .map_err(io_failure)?
    {
        Some(s) => w(out, format!("Signed in: {} at {}", s.email, s.server))?,
        None => w(
            out,
            "Signed in: no (run `amaterasu-sync login <address>`)".to_owned(),
        )?,
    }
    w(
        out,
        format!("Model:     {}  Profile: {}", binding.model, binding.profile),
    )?;
    if let Some(model) = binding.player_model() {
        let style = &model.playlist_style;
        w(
            out,
            format!(
                "Playlists: {}*.{} (separator {:?}, entries relative to {:?}, BOM {}, limit {})",
                if style.location.is_empty() {
                    String::new()
                } else {
                    format!("{}/", style.location)
                },
                style.extension,
                style.separator,
                style.relative_base,
                if style.bom { "yes" } else { "no" },
                style
                    .entry_limit
                    .map(|n| n.to_string())
                    .unwrap_or_else(|| "none".to_owned())
            ),
        )?;
    }
    let selection = card.selection().map_err(io_failure)?;
    w(
        out,
        format!(
            "Selection: {} entries (see `amaterasu-sync select list`)",
            selection.entries.len()
        ),
    )?;
    let manifest = card.manifest().map_err(io_failure)?;
    let bytes: u64 = manifest.tracks.iter().map(|t| t.size).sum();
    let limit = binding
        .player_model()
        .map(|m| format!(" of {}", m.track_limit))
        .unwrap_or_default();
    w(
        out,
        format!(
            "On Card:   {} tracks{limit} ({}), {} playlists",
            manifest.tracks.len(),
            format_bytes(bytes),
            manifest.playlists.len()
        ),
    )?;
    if let Ok(free) = card.free_space() {
        w(out, format!("Free:      {}", format_bytes(free)))?;
    }
    Ok(0)
}

/// Prints progress to stderr at most a few times a second.
struct Ticker {
    last: Mutex<Option<Instant>>,
    shown: Mutex<bool>,
}

impl Ticker {
    /// Redraw interval on a terminal; a log gets a line every few seconds.
    const EVERY: Duration = Duration::from_millis(250);
    const EVERY_LOGGED: Duration = Duration::from_secs(5);

    fn new() -> Self {
        Ticker {
            last: Mutex::new(None),
            shown: Mutex::new(false),
        }
    }

    fn tick(&self, p: &Progress) {
        let mut last = self.last.lock().unwrap();
        let now = Instant::now();
        let finished = p.done == p.total;
        let every = if io::stderr().is_terminal() {
            Self::EVERY
        } else {
            Self::EVERY_LOGGED
        };
        if !finished && last.is_some_and(|t| now.duration_since(t) < every) {
            return;
        }
        *last = Some(now);
        let eta = p
            .eta()
            .map(|d| format!("  ETA {}", format_duration(d)))
            .unwrap_or_default();
        let line = format!(
            "{}/{} tracks  {} of ~{}{eta}",
            p.done,
            p.total,
            format_bytes(p.bytes_written),
            format_bytes(p.bytes_total)
        );
        let mut err = io::stderr().lock();
        if err.is_terminal() {
            let _ = write!(err, "\r\x1b[2K{line}");
        } else {
            let _ = writeln!(err, "{line}");
        }
        let _ = err.flush();
        *self.shown.lock().unwrap() = true;
    }

    fn finish(&self) {
        if *self.shown.lock().unwrap() && io::stderr().is_terminal() {
            eprintln!();
        }
    }
}

fn format_duration(d: Duration) -> String {
    let secs = d.as_secs();
    match secs {
        0..=59 => format!("{secs}s"),
        60..=3599 => format!("{}m {:02}s", secs / 60, secs % 60),
        _ => format!("{}h {:02}m", secs / 3600, (secs % 3600) / 60),
    }
}
