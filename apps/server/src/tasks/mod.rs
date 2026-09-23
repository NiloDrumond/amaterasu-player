use crate::{
    state::AppState,
    tasks::{
        auth_tasks::delete_expired_sessions_tasks, transcode_tasks::evict_transcode_cache_task,
    },
};

mod auth_tasks;
mod transcode_tasks;

/// Both loops run forever; `join` keeps them on the single spawned task rather
/// than requiring the caller to remember to spawn each one.
pub async fn initialize_background_tasks(state: AppState, transcode_cache_max_bytes: u64) {
    tokio::join!(
        delete_expired_sessions_tasks(state.clone()),
        evict_transcode_cache_task(state, transcode_cache_max_bytes),
    );
}
