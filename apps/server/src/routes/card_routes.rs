use axum::{routing::post, Router};

use crate::{handlers::card_handlers, state::AppState};

pub fn card_routes() -> Router<AppState> {
    Router::new().route("/card-listing", post(card_handlers::card_listing))
}
