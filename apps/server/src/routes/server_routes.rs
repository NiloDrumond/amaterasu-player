use axum::{routing::get, Router};

use crate::{handlers::server_handlers, state::AppState};

pub fn server_routes() -> Router<AppState> {
    Router::new().route("/server", get(server_handlers::get_server))
}
