use std::sync::Arc;

use axum::{extract::State, Json};

use crate::{db::entities::ServerIdentity, dto::response::ServerResponse};

/// Public: tells a client, before it signs in, whether this address is an
/// Amaterasu Server, which one, and what version it runs.
pub async fn get_server(State(identity): State<Arc<ServerIdentity>>) -> Json<ServerResponse> {
    Json(ServerResponse::from(identity.as_ref()))
}
