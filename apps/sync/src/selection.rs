//! Working with the Card Selection from the command line: which library item
//! a typed name means, and what each entry costs on the Card. Pure.

use crate::card::{SelectionEntry, SelectionKind};
use crate::cli::kind_name;
use crate::http::Candidate;
use crate::listing::CardListing;

/// The candidate a typed name means: the one whose name matches exactly
/// (ignoring case), else the only one that contains it. Anything else is an
/// error that lists the choices, so the user can pick with `--id`.
pub fn pick(
    kind: SelectionKind,
    query: &str,
    candidates: Vec<Candidate>,
) -> Result<Candidate, String> {
    let wanted = query.trim().to_lowercase();
    let (exact, partial): (Vec<_>, Vec<_>) = candidates
        .into_iter()
        .filter(|c| c.name.to_lowercase().contains(&wanted))
        .partition(|c| c.name.to_lowercase() == wanted);
    let mut choices = if exact.is_empty() { partial } else { exact };
    match choices.len() {
        0 => Err(format!("no {} named {query:?}", kind_name(kind))),
        1 => Ok(choices.remove(0)),
        _ => {
            let mut message = format!(
                "{query:?} matches {} {}s; pick one with --id:",
                choices.len(),
                kind_name(kind)
            );
            for c in &choices {
                message.push_str(&format!("\n  {}  {}", c.id, label(c)));
            }
            Err(message)
        }
    }
}

/// A candidate as shown to the user: its name, and its detail if any.
pub fn label(c: &Candidate) -> String {
    match &c.detail {
        Some(detail) => format!("{} ({detail})", c.name),
        None => c.name.clone(),
    }
}

/// What one Card Selection entry brings to the Card.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct EntryTotals {
    /// Tracks it names (some may also be named by other entries).
    pub tracks: usize,
    /// Their estimated size.
    pub bytes: u64,
    /// Tracks no other entry names: what removing the entry takes off.
    pub only_here_tracks: usize,
    pub only_here_bytes: u64,
}

/// Totals per entry of a selection of `entry_count` entries, from the
/// listing's per-track `entries` indices.
pub fn entry_totals(listing: &CardListing, entry_count: usize) -> Vec<EntryTotals> {
    let mut totals = vec![EntryTotals::default(); entry_count];
    for track in &listing.tracks {
        let named: Vec<usize> = track
            .entries
            .iter()
            .map(|&i| i as usize)
            .filter(|&i| i < entry_count)
            .collect();
        for &i in &named {
            totals[i].tracks += 1;
            totals[i].bytes += track.estimated_bytes;
            if named.len() == 1 {
                totals[i].only_here_tracks += 1;
                totals[i].only_here_bytes += track.estimated_bytes;
            }
        }
    }
    totals
}

/// The `n` entries bringing the most bytes, largest first, with their index.
pub fn largest_entries(
    listing: &CardListing,
    entry_count: usize,
    n: usize,
) -> Vec<(usize, EntryTotals)> {
    let mut ranked: Vec<(usize, EntryTotals)> = entry_totals(listing, entry_count)
        .into_iter()
        .enumerate()
        .filter(|(_, t)| t.tracks > 0)
        .collect();
    ranked.sort_by(|a, b| b.1.bytes.cmp(&a.1.bytes).then(a.0.cmp(&b.0)));
    ranked.truncate(n);
    ranked
}

/// The `n` largest entries of `entries`, one line each, for an over-budget
/// refusal. `name_of` gives an entry's current name, if known.
pub fn largest_entries_text(
    listing: &CardListing,
    entries: &[SelectionEntry],
    name_of: impl Fn(&SelectionEntry) -> Option<String>,
    n: usize,
) -> String {
    let mut text = String::from("Largest selection entries:");
    for (index, totals) in largest_entries(listing, entries.len(), n) {
        let entry = &entries[index];
        let who = match (entry.kind, name_of(entry)) {
            (SelectionKind::Favorites, _) => "favorites".to_owned(),
            (kind, Some(name)) => format!("{} {name:?}", kind_name(kind)),
            (kind, None) => format!(
                "{} {}",
                kind_name(kind),
                entry.id.map(|id| id.to_string()).unwrap_or_default()
            ),
        };
        text.push_str(&format!(
            "\n  {who}: {} tracks, {} ({} only from it)",
            totals.tracks,
            format_bytes(totals.bytes),
            format_bytes(totals.only_here_bytes)
        ));
    }
    text
}

/// Bytes in decimal units, one decimal place: `8.0 MB`.
pub fn format_bytes(bytes: u64) -> String {
    const UNITS: [&str; 5] = ["kB", "MB", "GB", "TB", "PB"];
    if bytes < 1_000 {
        return format!("{bytes} B");
    }
    let mut value = bytes as f64 / 1_000.0;
    let mut unit = 0;
    while value >= 1_000.0 && unit < UNITS.len() - 1 {
        value /= 1_000.0;
        unit += 1;
    }
    format!("{value:.1} {}", UNITS[unit])
}
