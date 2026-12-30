//! `amaterasu-sync`: keeps a Card in step with part of one Account's library
//! on one Server.
//!
//! - [`engine`]: [`engine::sync`], the one entry point.
//! - [`api`]: the [`api::ServerApi`] seam; [`fake`] is an in-memory one.
//! - [`listing`]: the Card Listing, as the Server sends it.
//! - [`card`]: the [`card::Card`] boundary and what lives in `.amaterasu/`
//!   (binding, Card Selection, Card Manifest).
//! - [`m3u`]: the M3U writer, driven by the model's playlist style.
//! - [`model`]: Player models and their rules.
//! - [`plan`]: the planner, a pure function from those to a [`plan::Plan`].
//! - [`http`]: the real [`api::ServerApi`] over HTTP, plus sign-in and the
//!   library lookups `select` needs; [`session`] keeps bearer sessions in the
//!   user's config directory.
//! - [`kind`]: the Card Selection kinds, their words and library lookups.
//! - [`cli`], [`app`], [`selection`]: the command line, its commands, and the
//!   pure parts of `select` (name matching, per-entry totals); `output`
//!   prints plans, summaries and progress for them.

pub mod api;
pub mod app;
pub mod card;
pub mod cli;
pub mod engine;
pub mod fake;
pub mod http;
pub mod kind;
pub mod listing;
pub mod m3u;
pub mod model;
mod output;
pub mod plan;
pub mod selection;
pub mod session;
