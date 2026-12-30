//! What the commands print: the dry-run plan, the end-of-sync summary,
//! warnings, tables, and the progress line.

use std::io::{self, IsTerminal, Write};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use crate::card::{Card, SelectionEntry};
use crate::engine::{Progress, Report};
use crate::plan::{Action, Budget};
use crate::selection::format_bytes;

pub(crate) fn describe_bare(entry: &SelectionEntry) -> String {
    match entry.id {
        Some(id) => format!("{} {id}", entry.kind.word()),
        None => "favourites".to_owned(),
    }
}

/// Print rows under a header, columns padded; `right` columns align right.
pub(crate) fn print_table<const N: usize>(
    out: &mut dyn Write,
    header: [&str; N],
    rows: &[[String; N]],
    right: &[usize],
) -> io::Result<()> {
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
    writeln!(out, "{}", line(header.to_vec()))?;
    for row in rows {
        writeln!(out, "{}", line(row.iter().map(String::as_str).collect()))?;
    }
    Ok(())
}

pub(crate) fn warn_missing(out: &mut dyn Write, missing: &[SelectionEntry]) -> io::Result<()> {
    for entry in missing {
        writeln!(
            out,
            "warning: {} no longer exists on the Server (or is not yours); its tracks leave the Card. Remove it with `amaterasu-sync select remove {} --id {}`.",
            describe_bare(entry),
            entry.kind.word(),
            entry.id.map(|id| id.to_string()).unwrap_or_default()
        )
        ?;
    }
    Ok(())
}

pub(crate) fn print_plan(card: &Card, report: &Report, out: &mut dyn Write) -> io::Result<()> {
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
        writeln!(out, "{line}")?;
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
    ?;
    print_budget(&report.plan.budget, out)?;
    match report.plan.budget.check() {
        Ok(()) => writeln!(out, "It fits. Run without --dry-run to sync."),
        Err(overage) => writeln!(out, "A sync would refuse: {overage}."),
    }?;
    warn_missing(out, &report.missing_entries)?;
    warn_long_playlists(report, out)?;
    Ok(())
}

pub(crate) fn print_budget(budget: &Budget, out: &mut dyn Write) -> io::Result<()> {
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
}

pub(crate) fn warn_long_playlists(report: &Report, out: &mut dyn Write) -> io::Result<()> {
    for long in &report.long_playlists {
        writeln!(
            out,
            "warning: playlist {:?} has {} entries; the player reads only {}.",
            long.name, long.entries, long.limit
        )?;
    }
    Ok(())
}

/// The end-of-sync summary (spec, user story 41).
pub(crate) fn print_summary(report: &Report, out: &mut dyn Write) -> io::Result<()> {
    let w = |out: &mut dyn Write, text: String| writeln!(out, "{text}");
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

/// Prints progress to stderr at most a few times a second.
pub(crate) struct Ticker {
    last: Mutex<Option<Instant>>,
    shown: Mutex<bool>,
}

impl Ticker {
    /// Redraw interval on a terminal; a log gets a line every few seconds.
    const EVERY: Duration = Duration::from_millis(250);
    const EVERY_LOGGED: Duration = Duration::from_secs(5);

    pub(crate) fn new() -> Self {
        Ticker {
            last: Mutex::new(None),
            shown: Mutex::new(false),
        }
    }

    pub(crate) fn tick(&self, p: &Progress) {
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

    pub(crate) fn finish(&self) {
        if *self.shown.lock().unwrap() && io::stderr().is_terminal() {
            eprintln!();
        }
    }
}

pub(crate) fn format_duration(d: Duration) -> String {
    let secs = d.as_secs();
    match secs {
        0..=59 => format!("{secs}s"),
        60..=3599 => format!("{}m {:02}s", secs / 60, secs % 60),
        _ => format!("{}h {:02}m", secs / 3600, (secs % 3600) / 60),
    }
}
