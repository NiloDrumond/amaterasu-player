use axum::{routing::get, Router};

use crate::{handlers::transcode_handlers, state::AppState};

pub fn transcode_routes() -> Router<AppState> {
    Router::new().route("/transcode/profiles", get(transcode_handlers::get_profiles))
}
