//! `amaterasu-sync`: keeps a Card in step with part of one Account's library
//! on one Server.
//!
//! - [`listing`]: the Card Listing, as the Server sends it.
//! - [`card`]: what lives in `.amaterasu/` on the Card (binding, Card
//!   Selection, Card Manifest).
//! - [`model`]: Player models and their rules.
//! - [`plan`]: the planner, a pure function from those to a [`plan::Plan`].

pub mod card;
pub mod listing;
pub mod model;
pub mod plan;
