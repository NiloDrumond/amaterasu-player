//! Cards: storage for portable players with no network, kept in step with
//! part of a library by `amaterasu-sync`. The server owns the rules that turn
//! a track into a file on a Card, so paths and embedded tags always come from
//! the same tag context.

pub mod listing;
pub mod paths;
pub mod player_model;

pub use listing::{assemble_listing, ResolvedEntry};
pub use paths::{card_paths, playlist_file_names, TrackPathInput};
pub use player_model::{PathRules, PlayerModel};
