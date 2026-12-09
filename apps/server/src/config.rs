use crate::auth::media_token;
use std::env;
use std::fmt;

#[derive(Clone)]
pub struct Config {
    pub database_url: String,
    pub server_host: String,
    pub server_port: u16,
    pub library_path: String,
    pub log_dir: String,
    pub data_dir: String,
    pub loki_url: Option<String>,
    pub grafana_url: Option<String>,
    pub admin_email: Option<String>,
    pub admin_password: Option<String>,
    pub admin_name: Option<String>,
    pub skip_initial_scan: bool,
    pub database_max_connections: u32,
    pub trust_proxy_headers: bool,
    pub cors_allowed_origins: Option<String>,
    pub transcode_concurrency: usize,
    pub transcode_cache_max_bytes: u64,
    /// Six hours, unless `MEDIA_TOKEN_TTL_SECS` shortens it in a dev build;
    /// see [`media_token::ttl_from`].
    pub media_token_ttl: chrono::Duration,
    pub musicbrainz: MusicBrainzConfig,
}

#[derive(Debug, Clone)]
pub struct MusicBrainzConfig {
    pub enabled: bool,
    /// MB rejects unidentified clients; `Some(_)` whenever enabled.
    pub user_agent: Option<String>,
    pub base_url: String,
    pub cover_art_archive_base_url: String,
    pub max_candidates: usize,
}

const DEFAULT_MB_BASE_URL: &str = "https://musicbrainz.org/ws/2/";
const DEFAULT_CAA_BASE_URL: &str = "https://coverartarchive.org/";
const DEFAULT_MB_MAX_CANDIDATES: usize = 5;

impl Config {
    pub fn from_env() -> anyhow::Result<Self> {
        dotenvy::dotenv().ok();

        let mb_enabled = optional_env("MUSICBRAINZ_ENABLED")
            .map(|v| v.eq_ignore_ascii_case("true"))
            .unwrap_or(true);
        let mb_user_agent = optional_env("MUSICBRAINZ_USER_AGENT");
        if mb_enabled && mb_user_agent.is_none() {
            anyhow::bail!(
                "MUSICBRAINZ_ENABLED=true but MUSICBRAINZ_USER_AGENT is not set. \
                 MusicBrainz rejects unidentified clients."
            );
        }

        let musicbrainz = MusicBrainzConfig {
            enabled: mb_enabled,
            user_agent: mb_user_agent,
            base_url: optional_env("MUSICBRAINZ_BASE_URL")
                .unwrap_or_else(|| DEFAULT_MB_BASE_URL.to_string()),
            cover_art_archive_base_url: optional_env("COVER_ART_ARCHIVE_BASE_URL")
                .unwrap_or_else(|| DEFAULT_CAA_BASE_URL.to_string()),
            max_candidates: optional_env("MUSICBRAINZ_MAX_CANDIDATES")
                .and_then(|v| v.parse().ok())
                .unwrap_or(DEFAULT_MB_MAX_CANDIDATES),
        };

        Ok(Config {
            database_url: env::var("DATABASE_URL")?,
            server_host: env::var("SERVER_HOST").unwrap_or_else(|_| "0.0.0.0".to_string()),
            server_port: env::var("SERVER_PORT")
                .ok()
                .and_then(|v| v.parse().ok())
                .unwrap_or(3000),
            library_path: env::var("LIBRARY_PATH")?,
            data_dir: env::var("DATA_DIR").unwrap_or_else(|_| "./data".to_string()),
            log_dir: env::var("LOG_DIR").unwrap_or_else(|_| "./logs".to_string()),
            loki_url: optional_env("LOKI_URL"),
            grafana_url: optional_env("GRAFANA_URL"),
            admin_email: optional_env("ADMIN_EMAIL"),
            admin_password: optional_env("ADMIN_PASSWORD"),
            admin_name: optional_env("ADMIN_NAME"),
            skip_initial_scan: optional_env("SKIP_INITIAL_SCAN").unwrap_or_default() == "true",
            database_max_connections: optional_env("DATABASE_MAX_CONNECTIONS")
                .and_then(|v| v.parse().ok())
                .unwrap_or(10),
            trust_proxy_headers: optional_env("TRUST_PROXY_HEADERS")
                .map(|v| v.eq_ignore_ascii_case("true"))
                .unwrap_or(false),
            cors_allowed_origins: optional_env("CORS_ALLOWED_ORIGINS"),
            transcode_concurrency: parse_concurrency(
                optional_env("TRANSCODE_CONCURRENCY").as_deref(),
                default_transcode_concurrency(),
            ),
            transcode_cache_max_bytes: parse_cache_max_bytes(
                optional_env("TRANSCODE_CACHE_MAX_GB").as_deref(),
            ),
            media_token_ttl: media_token::ttl_from(optional_env("MEDIA_TOKEN_TTL_SECS").as_deref()),
            musicbrainz,
        })
    }
}

fn optional_env(key: &str) -> Option<String> {
    match env::var(key) {
        Ok(val) if !val.trim().is_empty() => Some(val),
        _ => None,
    }
}

/// Falls back to the provided default if the value is missing or unparseable.
/// Floored at 1 so that a misconfigured 0 cannot deadlock the concurrency semaphore.
fn parse_concurrency(raw: Option<&str>, default: usize) -> usize {
    raw.and_then(|v| v.trim().parse::<usize>().ok())
        .map(|v| v.max(1))
        .unwrap_or(default)
}

/// Expressed in whole gigabytes for operator convenience; 0 means "evict down
/// to nothing", which is the closest thing to disabling the cache.
fn parse_cache_max_bytes(raw: Option<&str>) -> u64 {
    const GIB: u64 = 1024 * 1024 * 1024;
    raw.and_then(|v| v.trim().parse::<u64>().ok())
        .unwrap_or(10)
        .saturating_mul(GIB)
}

/// Half of available parallelism, so a transcode burst leaves the request path
/// responsive on small hosts. `available_parallelism` fails on some containers;
/// 2 is a safe floor.
fn default_transcode_concurrency() -> usize {
    std::thread::available_parallelism()
        .map(|n| (n.get() / 2).max(1))
        .unwrap_or(2)
}

impl fmt::Debug for Config {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Config")
            .field("database_url", &"[REDACTED]")
            .field("server_host", &self.server_host)
            .field("server_port", &self.server_port)
            .field("library_path", &self.library_path)
            .field("log_dir", &self.log_dir)
            .field("data_dir", &self.data_dir)
            .field("loki_url", &self.loki_url)
            .field("grafana_url", &self.grafana_url)
            .field("admin_email", &self.admin_email)
            .field("admin_password", &"[REDACTED]")
            .field("admin_name", &self.admin_name)
            .field("skip_initial_scan", &self.skip_initial_scan)
            .field("database_max_connections", &self.database_max_connections)
            .field("trust_proxy_headers", &self.trust_proxy_headers)
            .field("cors_allowed_origins", &self.cors_allowed_origins)
            .field("transcode_concurrency", &self.transcode_concurrency)
            .field("transcode_cache_max_bytes", &self.transcode_cache_max_bytes)
            .field("media_token_ttl", &self.media_token_ttl)
            .field("musicbrainz", &self.musicbrainz)
            .finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn concurrency_falls_back_to_default_when_unset_or_invalid() {
        assert_eq!(parse_concurrency(None, 4), 4);
        assert_eq!(parse_concurrency(Some("not-a-number"), 4), 4);
        assert_eq!(parse_concurrency(Some(""), 4), 4);
    }

    #[test]
    fn concurrency_is_clamped_to_at_least_one() {
        assert_eq!(parse_concurrency(Some("0"), 4), 1);
    }

    #[test]
    fn concurrency_parses_explicit_value() {
        assert_eq!(parse_concurrency(Some("3"), 4), 3);
    }

    #[test]
    fn cache_max_bytes_defaults_to_ten_gigabytes() {
        assert_eq!(parse_cache_max_bytes(None), 10 * 1024 * 1024 * 1024);
    }

    #[test]
    fn cache_max_bytes_parses_gigabytes() {
        assert_eq!(parse_cache_max_bytes(Some("2")), 2 * 1024 * 1024 * 1024);
    }

    #[test]
    fn cache_max_bytes_allows_zero_to_disable_caching_growth() {
        assert_eq!(parse_cache_max_bytes(Some("0")), 0);
    }
}
