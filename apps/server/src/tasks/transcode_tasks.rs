use std::time::Duration;

use tokio::time::sleep;

use crate::{
    state::AppState,
    transcoding::eviction::{sweep, sweep_stale_parts},
};

/// Sweeping every 30 minutes keeps the cache near its cap without doing a full
/// directory walk on the request path.
pub const TRANSCODE_SWEEP_INTERVAL: Duration = Duration::from_secs(60 * 30);

pub async fn evict_transcode_cache_task(state: AppState, max_bytes: u64) {
    loop {
        let root = state.transcoder.root().to_path_buf();

        let size_result = {
            let root = root.clone();
            tokio::task::spawn_blocking(move || sweep(&root, max_bytes)).await
        };
        match size_result {
            Ok(Ok(freed)) if freed > 0 => {
                tracing::info!("Evicted {freed} bytes from the transcode cache");
            }
            Ok(Ok(_)) => {}
            Ok(Err(e)) => tracing::warn!("Transcode cache sweep failed: {e}"),
            Err(e) => tracing::warn!("Transcode cache sweep panicked: {e}"),
        }

        let stale_parts_result =
            tokio::task::spawn_blocking(move || sweep_stale_parts(&root)).await;
        match stale_parts_result {
            Ok(Ok(freed)) if freed > 0 => {
                tracing::info!(
                    "Evicted {freed} bytes of stale .part files from the transcode cache"
                );
            }
            Ok(Ok(_)) => {}
            Ok(Err(e)) => tracing::warn!("Stale .part sweep failed: {e}"),
            Err(e) => tracing::warn!("Stale .part sweep panicked: {e}"),
        }

        sleep(TRANSCODE_SWEEP_INTERVAL).await;
    }
}
