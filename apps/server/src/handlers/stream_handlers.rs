use axum::{
    body::Body,
    extract::{Path, Query, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
};
use chrono::{DateTime, Utc};
use tokio::io::{AsyncReadExt, AsyncSeekExt, SeekFrom};
use tokio_util::io::ReaderStream;
use uuid::Uuid;

use crate::{
    auth::middleware::AuthUser,
    db::entities::Track,
    dto::request::ProfileQuery,
    error::{AppError, AppResult},
    repositories::track_repository::TrackTagContext,
    repositories::TrackRepository,
    state::AppState,
    streaming::range_parser::{parse_range, RangeError},
    transcoding::{version::passthrough_version, TrackTags, TranscodeProfile},
};

const HTTP_DATE_FMT: &str = "%a, %d %b %Y %H:%M:%S GMT";

pub async fn stream_track(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<Uuid>,
    Query(query): Query<ProfileQuery>,
    headers: HeaderMap,
) -> AppResult<Response> {
    let profile = query.resolve()?;

    let track = TrackRepository::find_by_id(&state.db, id)
        .await?
        .ok_or(AppError::NotFound)?;

    let source = resolve_source(&state, &track, auth.user.id, profile).await?;

    let mut file = tokio::fs::File::open(&source)
        .await
        .map_err(|_| AppError::NotFound)?;

    let total = file
        .metadata()
        .await
        .map_err(|e| AppError::Internal(anyhow::anyhow!(e)))?
        .len();

    let etag = etag_for(&track, profile, &source);
    // `file_modified_at` is the *source* file's mtime, set only by the
    // scanner. For passthrough it is a correct conditional-request
    // validator: a tag edit doesn't change the source bytes. For an encoded
    // profile it is not: a tag edit changes `metadata_fingerprint` (and
    // therefore the ETag above) without touching the source mtime at all. A
    // client that caches both validators and revalidates with both headers
    // would otherwise fall through an ETag mismatch straight into an
    // If-Modified-Since match and get a false 304 for stale tags — see
    // `encoded_profile_does_not_fall_back_to_a_stale_if_modified_since`
    // below. Restricting the conditional time to passthrough closes that,
    // and since it's then never used to decide freshness for an encoded
    // profile, the response stops advertising Last-Modified for one too —
    // otherwise it would dangle as a validator the server no longer honours.
    let conditional_time = conditional_time_for(profile, track.file_modified_at);
    let last_modified = conditional_time.map(format_http_date);

    if is_not_modified(&headers, &etag, conditional_time) {
        return Ok(build_not_modified(&etag, last_modified.as_deref()));
    }

    let mime = mime_for_profile(&track.file_path, profile);
    let common = CommonHeaders {
        mime,
        etag: &etag,
        last_modified: last_modified.as_deref(),
    };

    if let Some(range_header) = headers.get(header::RANGE).and_then(|h| h.to_str().ok()) {
        match parse_range(range_header, total) {
            Ok((start, end, total)) => {
                file.seek(SeekFrom::Start(start))
                    .await
                    .map_err(|e| AppError::Internal(anyhow::anyhow!(e)))?;
                let len = end - start + 1;
                let stream = ReaderStream::new(file.take(len));
                let body = Body::from_stream(stream);
                return Ok(build_partial(body, start, end, total, len, common));
            }
            Err(RangeError::NotSatisfiable) => {
                return Ok(build_range_not_satisfiable(total));
            }
            Err(RangeError::Malformed) => return Err(AppError::InvalidRangeHeader),
        }
    }

    let stream = ReaderStream::new(file);
    let body = Body::from_stream(stream);
    Ok(build_full(body, total, common))
}

/// Serves a fully-tagged file for offline storage.
///
/// Profile selection behaves exactly like `/stream` — a missing `profile`
/// still resolves to `Original` passthrough via `ProfileQuery::resolve()` —
/// but the response always carries `Content-Disposition: attachment` with a
/// human-readable filename, so a client saves the bytes instead of playing
/// them inline.
pub async fn download_track(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<Uuid>,
    Query(query): Query<ProfileQuery>,
    headers: HeaderMap,
) -> AppResult<Response> {
    let profile = query.resolve()?;

    let track = TrackRepository::find_by_id(&state.db, id)
        .await?
        .ok_or(AppError::NotFound)?;

    let source = resolve_source(&state, &track, auth.user.id, profile).await?;

    let mut file = tokio::fs::File::open(&source)
        .await
        .map_err(|_| AppError::NotFound)?;
    let total = file
        .metadata()
        .await
        .map_err(|e| AppError::Internal(anyhow::anyhow!(e)))?
        .len();

    let etag = etag_for(&track, profile, &source);
    let last_modified = track.file_modified_at.map(format_http_date);
    let mime = mime_for_profile(&track.file_path, profile);

    let ext = extension_for(profile, &track.file_path);
    // The same context that tagged the file also names it, so the download's
    // filename matches its embedded metadata.
    let context = TrackRepository::find_tag_context(&state.db, track.id, auth.user.id).await?;
    let filename = content_disposition_filename(
        &track.title,
        context.artist_name.as_deref(),
        track.track_no,
        ext,
    );

    let common = CommonHeaders {
        mime,
        etag: &etag,
        last_modified: last_modified.as_deref(),
    };

    // Range support matters here too: an interrupted download resumes instead
    // of restarting, which is the difference between usable and not on mobile.
    let mut response =
        if let Some(range_header) = headers.get(header::RANGE).and_then(|h| h.to_str().ok()) {
            match parse_range(range_header, total) {
                Ok((start, end, total)) => {
                    file.seek(SeekFrom::Start(start))
                        .await
                        .map_err(|e| AppError::Internal(anyhow::anyhow!(e)))?;
                    let len = end - start + 1;
                    let body = Body::from_stream(ReaderStream::new(file.take(len)));
                    build_partial(body, start, end, total, len, common)
                }
                Err(RangeError::NotSatisfiable) => build_range_not_satisfiable(total),
                Err(RangeError::Malformed) => return Err(AppError::InvalidRangeHeader),
            }
        } else {
            build_full(Body::from_stream(ReaderStream::new(file)), total, common)
        };

    response.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        header_val(format!("attachment; filename=\"{filename}\"")),
    );

    Ok(response)
}

struct CommonHeaders<'a> {
    mime: &'static str,
    etag: &'a str,
    last_modified: Option<&'a str>,
}

fn build_full(body: Body, total: u64, common: CommonHeaders<'_>) -> Response {
    let mut response = (StatusCode::OK, body).into_response();
    let h = response.headers_mut();
    insert_common_headers(h, &common);
    h.insert(header::CONTENT_LENGTH, header_val(total.to_string()));
    response
}

fn build_partial(
    body: Body,
    start: u64,
    end: u64,
    total: u64,
    len: u64,
    common: CommonHeaders<'_>,
) -> Response {
    let mut response = (StatusCode::PARTIAL_CONTENT, body).into_response();
    let h = response.headers_mut();
    insert_common_headers(h, &common);
    h.insert(header::CONTENT_LENGTH, header_val(len.to_string()));
    h.insert(
        header::CONTENT_RANGE,
        header_val(format!("bytes {start}-{end}/{total}")),
    );
    response
}

fn build_range_not_satisfiable(total: u64) -> Response {
    let mut response = AppError::RangeNotSatisfiable.into_response();
    response.headers_mut().insert(
        header::CONTENT_RANGE,
        header_val(format!("bytes */{total}")),
    );
    response
}

fn build_not_modified(etag: &str, last_modified: Option<&str>) -> Response {
    let mut response = StatusCode::NOT_MODIFIED.into_response();
    let h = response.headers_mut();
    h.insert(header::ETAG, header_val(etag.to_string()));
    if let Some(lm) = last_modified {
        h.insert(header::LAST_MODIFIED, header_val(lm.to_string()));
    }
    h.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-cache"),
    );
    response
}

fn insert_common_headers(h: &mut axum::http::HeaderMap, c: &CommonHeaders<'_>) {
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static(c.mime));
    h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    h.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-cache"),
    );
    h.insert(header::ETAG, header_val(c.etag.to_string()));
    if let Some(lm) = c.last_modified {
        h.insert(header::LAST_MODIFIED, header_val(lm.to_string()));
    }
}

fn header_val(s: String) -> HeaderValue {
    HeaderValue::from_str(&s).unwrap_or(HeaderValue::from_static(""))
}

fn mime_for(path: &str) -> &'static str {
    let ext = path
        .rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "mp3" => "audio/mpeg",
        "flac" => "audio/flac",
        "ogg" | "oga" => "audio/ogg",
        "opus" => "audio/ogg; codecs=opus",
        "m4a" | "mp4" => "audio/mp4",
        "wav" => "audio/wav",
        "aac" => "audio/aac",
        _ => "application/octet-stream",
    }
}

fn etag_for(track: &Track, profile: TranscodeProfile, source: &std::path::Path) -> String {
    if profile.is_passthrough() {
        // Historical format, byte-for-byte: existing client caches stay valid
        // across this upgrade. It is also the Card's content version.
        return format!("W/\"{}\"", passthrough_version(track));
    }

    // `source` is the cache file `resolve_source` already produced, and its
    // filename stem *is* the cache key: `{audio_hash}-{metadata_fingerprint}
    // -{profile}`. Reusing it ties the ETag to the exact identity that decides
    // whether a re-encode happens. If a tag edit changes the fingerprint,
    // `ensure` computes a different cache key and re-encodes — and this ETag
    // changes too, so a stale client can never get a 304 for a representation
    // it has never actually seen (a plain `-{slug}` suffix would collide here:
    // same audio, same profile, different tags, same ETag, wrong 304).
    let key = source
        .file_stem()
        .and_then(|s| s.to_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| {
            // Unreachable today — `resolve_source` always yields a cache path
            // with a filename — but a bare `profile.slug()` fallback would be
            // a severe failure mode if it ever were reached: every track on
            // the same profile would share one ETag (`W/"mp3-320"`), and
            // clients would get cross-track 304s, silently playing the wrong
            // song's cached audio. Folding in the audio hash keeps the
            // fallback scoped to this track even though, lacking the cache
            // key, it can't reflect the metadata fingerprint.
            let hash: String = track
                .audio_hash
                .iter()
                .take(16)
                .map(|b| format!("{b:02x}"))
                .collect();
            format!("{hash}-{}", profile.slug())
        });
    format!("W/\"{key}\"")
}

fn mime_for_profile(source_path: &str, profile: TranscodeProfile) -> &'static str {
    profile.mime().unwrap_or_else(|| mime_for(source_path))
}

/// The container extension for the download's filename: the profile's own
/// extension when transcoding, or a sanitized guess from the source path
/// when serving the original file verbatim.
///
/// `file_path` is a library filename, not user-entered metadata, but it's
/// still attacker-controlled by anyone who can drop a file under the mounted
/// `/music` volume — and it feeds the same `Content-Disposition` header as
/// `content_disposition_filename`'s output, unquoted-string-terminator risk
/// and all. `sanitize_extension` closes that.
pub(crate) fn extension_for(profile: TranscodeProfile, file_path: &str) -> &str {
    profile.extension().unwrap_or_else(|| {
        sanitize_extension(file_path.rsplit_once('.').map(|(_, e)| e).unwrap_or(""))
    })
}

/// Restricts a raw source-file extension to `[A-Za-z0-9]+` before it goes
/// into a `Content-Disposition` header value.
///
/// `sanitize_filename_part` strips a blocklist of characters because titles
/// and artist names need to stay readable for arbitrary human text. An
/// extension has no such need — a real one is always plain alphanumerics —
/// so an allowlist here is strictly tighter than reusing the blocklist would
/// be, and it can't be bypassed by a character neither list anticipated.
fn sanitize_extension(raw: &str) -> &str {
    if !raw.is_empty() && raw.chars().all(|c| c.is_ascii_alphanumeric()) {
        raw
    } else {
        "audio"
    }
}

/// Builds a human-friendly, filesystem-safe filename for the download.
///
/// The value is also embedded in a `Content-Disposition` header, so quotes and
/// control characters have to go: a stray `"` would terminate the header's
/// quoted string and let the rest be reinterpreted.
fn content_disposition_filename(
    title: &str,
    artist: Option<&str>,
    track_no: Option<i32>,
    ext: &str,
) -> String {
    let mut parts: Vec<String> = Vec::new();
    if let Some(n) = track_no {
        parts.push(format!("{n:02}"));
    }
    if let Some(a) = artist {
        let a = sanitize_filename_part(a);
        if !a.is_empty() {
            parts.push(a);
        }
    }
    let title = sanitize_filename_part(title);
    if !title.is_empty() {
        parts.push(title);
    }

    let stem = parts.join(" - ");
    let stem = if stem.trim().is_empty() {
        "track".to_string()
    } else {
        stem
    };
    format!("{stem}.{ext}")
}

fn sanitize_filename_part(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => ' ',
            c if c.is_control() => ' ',
            c => c,
        })
        .collect();

    cleaned.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn format_http_date(dt: DateTime<Utc>) -> String {
    dt.format(HTTP_DATE_FMT).to_string()
}

/// Only passthrough may use the source file's mtime as a conditional-request
/// validator; an encoded profile's actual freshness is decided by the ETag
/// (which folds in the metadata fingerprint), so its Last-Modified must not
/// participate in revalidation at all.
fn conditional_time_for(
    profile: TranscodeProfile,
    file_modified_at: Option<DateTime<Utc>>,
) -> Option<DateTime<Utc>> {
    profile
        .is_passthrough()
        .then_some(file_modified_at)
        .flatten()
}

fn is_not_modified(
    headers: &HeaderMap,
    etag: &str,
    file_modified_at: Option<DateTime<Utc>>,
) -> bool {
    if let Some(inm) = headers
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
    {
        if inm.split(',').any(|t| t.trim() == etag) {
            return true;
        }
    }

    if let (Some(ims), Some(modified)) = (
        headers
            .get(header::IF_MODIFIED_SINCE)
            .and_then(|v| v.to_str().ok()),
        file_modified_at,
    ) {
        if let Ok(ims_dt) = DateTime::parse_from_rfc2822(ims) {
            let ims_utc = ims_dt.with_timezone(&Utc);
            // Compare at second precision since HTTP dates don't carry sub-second.
            if modified.timestamp() <= ims_utc.timestamp() {
                return true;
            }
        }
    }

    false
}

/// Maps a track plus profile onto a readable path: the library file itself for
/// passthrough, or a cache entry (encoding it first if absent). `user_id`
/// picks whose genre tags the encoded file carries.
pub(crate) async fn resolve_source(
    state: &AppState,
    track: &Track,
    user_id: Uuid,
    profile: TranscodeProfile,
) -> AppResult<std::path::PathBuf> {
    if profile.is_passthrough() {
        return Ok(std::path::PathBuf::from(&track.file_path));
    }

    let context = TrackRepository::find_tag_context(&state.db, track.id, user_id).await?;
    let tags = tags_for(track, &context);

    state
        .transcoder
        .ensure(
            std::path::Path::new(&track.file_path),
            &track.audio_hash,
            &tags,
            profile,
        )
        .await
        .map_err(|e| AppError::Internal(anyhow::anyhow!(e)))
}

/// `track.date` is a `NaiveDate`; ffmpeg wants a string, and ISO-8601 is what
/// both ID3 and Vorbis comments expect.
pub(crate) fn tags_for(track: &Track, context: &TrackTagContext) -> TrackTags {
    TrackTags {
        title: Some(track.title.clone()),
        artist: context.artist_name.clone(),
        album: context.album_title.clone(),
        track_no: track.track_no,
        disc: track.disc,
        date: track.date.map(|d| d.to_string()),
        album_artist: context.album_artist_name.clone(),
        genre: context.genre.clone(),
        cover: context.cover_path.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;
    use chrono::TimeZone;

    #[test]
    fn tags_for_carries_album_artist_genre_and_cover_from_context() {
        let mut track = test_track(vec![1; 32], None);
        track.title = "Song".into();
        let context = TrackTagContext {
            artist_name: Some("Guest".into()),
            album_title: Some("Compilation".into()),
            album_artist_name: Some("Various Artists".into()),
            genre: Some("Shoegaze".into()),
            cover_path: Some("abc.jpg".into()),
        };

        let tags = tags_for(&track, &context);

        assert_eq!(tags.artist.as_deref(), Some("Guest"));
        assert_eq!(tags.album_artist.as_deref(), Some("Various Artists"));
        assert_eq!(tags.genre.as_deref(), Some("Shoegaze"));
        assert_eq!(tags.cover.as_deref(), Some("abc.jpg"));
    }

    fn test_track(audio_hash: Vec<u8>, file_modified_at: Option<DateTime<Utc>>) -> Track {
        let now = Utc::now();
        Track {
            id: Uuid::nil(),
            audio_hash,
            album_id: None,
            file_path: String::new(),
            title: String::new(),
            sort_title: String::new(),
            artist_id: None,
            disc: None,
            track_no: None,
            date: None,
            composer: None,
            comment: None,
            original_title: None,
            original_artist: None,
            original_album: None,
            format: String::new(),
            codec: String::new(),
            duration_ms: 0,
            bitrate: None,
            sample_rate: None,
            channels: None,
            file_size_bytes: None,
            file_modified_at,
            replaygain_track_gain: None,
            replaygain_track_peak: None,
            metadata_modified_at: None,
            deleted_at: None,
            locked_at: None,
            approved: false,
            mb_lookup_status: None,
            mb_lookup_attempted_at: None,
            created_at: now,
            updated_at: now,
        }
    }

    #[test]
    fn mime_for_known_extensions() {
        assert_eq!(mime_for("/music/song.mp3"), "audio/mpeg");
        assert_eq!(mime_for("track.FLAC"), "audio/flac");
        assert_eq!(mime_for("x.ogg"), "audio/ogg");
        assert_eq!(mime_for("x.opus"), "audio/ogg; codecs=opus");
        assert_eq!(mime_for("x.m4a"), "audio/mp4");
        assert_eq!(mime_for("x.wav"), "audio/wav");
    }

    #[test]
    fn mime_for_unknown_or_missing_extension() {
        assert_eq!(mime_for("noext"), "application/octet-stream");
        assert_eq!(mime_for(""), "application/octet-stream");
    }

    #[test]
    fn etag_for_uses_audio_hash_prefix_when_long_enough() {
        let hash: Vec<u8> = (0u8..16).collect();
        let t = test_track(hash, None);
        assert_eq!(
            etag_for(&t, TranscodeProfile::Original, std::path::Path::new("")),
            "W/\"0001020304050607\""
        );
    }

    #[test]
    fn etag_for_falls_back_to_mtime_when_hash_short() {
        let mtime = Utc.with_ymd_and_hms(2024, 6, 15, 10, 30, 0).unwrap();
        let mut t = test_track(vec![1, 2, 3], Some(mtime));
        t.file_size_bytes = Some(4096);
        assert_eq!(
            etag_for(&t, TranscodeProfile::Original, std::path::Path::new("")),
            format!("W/\"{}-4096\"", mtime.timestamp())
        );
    }

    #[test]
    fn short_hash_etag_uses_the_size_the_card_listing_uses() {
        // The Card Listing's `Original` version must equal this ETag, so both
        // take the size from the track row, not from a stat of the file.
        let mtime = Utc.with_ymd_and_hms(2024, 6, 15, 10, 30, 0).unwrap();
        let mut t = test_track(vec![1, 2, 3], Some(mtime));
        t.file_size_bytes = Some(4096);
        let etag = etag_for(&t, TranscodeProfile::Original, std::path::Path::new(""));
        assert_eq!(etag, format!("W/\"{}-4096\"", mtime.timestamp()));
        assert_eq!(
            etag,
            format!(
                "W/\"{}\"",
                crate::transcoding::version::content_version(
                    &t,
                    &TrackTags::default(),
                    TranscodeProfile::Original,
                )
            )
        );
    }

    #[test]
    fn is_not_modified_if_none_match_exact() {
        let mut h = HeaderMap::new();
        h.insert(
            header::IF_NONE_MATCH,
            HeaderValue::from_static("W/\"abc123\""),
        );
        assert!(is_not_modified(&h, "W/\"abc123\"", None));
    }

    #[test]
    fn is_not_modified_if_none_match_in_list() {
        let mut h = HeaderMap::new();
        h.insert(
            header::IF_NONE_MATCH,
            HeaderValue::from_str(r#"W/"other", W/"target""#).unwrap(),
        );
        assert!(is_not_modified(&h, "W/\"target\"", None));
    }

    #[test]
    fn is_not_modified_false_when_etag_differs() {
        let mut h = HeaderMap::new();
        h.insert(header::IF_NONE_MATCH, HeaderValue::from_static("W/\"a\""));
        assert!(!is_not_modified(&h, "W/\"b\"", None));
    }

    #[test]
    fn is_not_modified_if_modified_since_when_not_newer() {
        let modified = Utc.with_ymd_and_hms(2020, 1, 1, 12, 0, 0).unwrap();
        let ims = format_http_date(Utc.with_ymd_and_hms(2020, 1, 1, 13, 0, 0).unwrap());
        let mut h = HeaderMap::new();
        h.insert(
            header::IF_MODIFIED_SINCE,
            HeaderValue::from_str(&ims).unwrap(),
        );
        assert!(is_not_modified(&h, "W/\"x\"", Some(modified)));
    }

    #[test]
    fn conditional_time_for_passthrough_passes_through_file_modified_at() {
        let modified = Utc.with_ymd_and_hms(2020, 1, 1, 12, 0, 0).unwrap();
        assert_eq!(
            conditional_time_for(TranscodeProfile::Original, Some(modified)),
            Some(modified)
        );
    }

    #[test]
    fn conditional_time_for_encoded_profile_is_always_none() {
        let modified = Utc.with_ymd_and_hms(2020, 1, 1, 12, 0, 0).unwrap();
        assert_eq!(
            conditional_time_for(TranscodeProfile::Mp3_320, Some(modified)),
            None
        );
        assert_eq!(conditional_time_for(TranscodeProfile::Opus_128, None), None);
    }

    // Regression test for the bug this fix closes: a client that cached an
    // encoded profile's ETag *and* Last-Modified, then sees a tag edit change
    // the metadata fingerprint (and therefore the ETag) without touching the
    // source file's mtime, sends both headers on revalidation. Per RFC 7232
    // §6 the server should ignore If-Modified-Since once If-None-Match is
    // present; before this fix, `is_not_modified` was handed the raw source
    // mtime for every profile, so an ETag mismatch fell through to the IMS
    // branch and produced a false 304 — the client kept serving stale tags
    // forever. This exercises exactly the call `stream_track` makes:
    // `is_not_modified(&headers, &etag, conditional_time_for(profile, ..))`.
    #[test]
    fn encoded_profile_does_not_fall_back_to_a_stale_if_modified_since() {
        let modified = Utc.with_ymd_and_hms(2020, 1, 1, 12, 0, 0).unwrap();
        // The client's cached (now-stale) Last-Modified exactly matches the
        // untouched source mtime, so the IMS branch alone would say "not
        // modified" if it were consulted.
        let ims = format_http_date(modified);
        let mut h = HeaderMap::new();
        h.insert(
            header::IF_MODIFIED_SINCE,
            HeaderValue::from_str(&ims).unwrap(),
        );
        // The client's cached (now-stale) ETag, which no longer matches the
        // fresh one the server just computed after the tag edit.
        h.insert(
            header::IF_NONE_MATCH,
            HeaderValue::from_static("W/\"stale-cache-key\""),
        );

        let conditional_time = conditional_time_for(TranscodeProfile::Mp3_320, Some(modified));
        assert!(
            !is_not_modified(&h, "W/\"fresh-cache-key\"", conditional_time),
            "an encoded profile must not honour If-Modified-Since when If-None-Match mismatches"
        );
    }

    #[test]
    fn is_modified_when_newer_than_if_modified_since() {
        let modified = Utc.with_ymd_and_hms(2020, 1, 2, 12, 0, 0).unwrap();
        let ims = format_http_date(Utc.with_ymd_and_hms(2020, 1, 1, 0, 0, 0).unwrap());
        let mut h = HeaderMap::new();
        h.insert(
            header::IF_MODIFIED_SINCE,
            HeaderValue::from_str(&ims).unwrap(),
        );
        assert!(!is_not_modified(&h, "W/\"x\"", Some(modified)));
    }

    #[test]
    fn format_http_date_roundtrips_for_if_modified_since() {
        let dt = Utc.with_ymd_and_hms(2019, 11, 29, 0, 0, 0).unwrap();
        let s = format_http_date(dt);
        let parsed = DateTime::parse_from_rfc2822(&s)
            .unwrap()
            .with_timezone(&Utc);
        assert_eq!(parsed.timestamp(), dt.timestamp());
    }

    #[test]
    fn etag_for_original_is_unchanged_from_the_pre_transcode_format() {
        let hash: Vec<u8> = (0u8..16).collect();
        let t = test_track(hash, None);
        // Byte-identical to what clients already have cached.
        assert_eq!(
            etag_for(&t, TranscodeProfile::Original, std::path::Path::new("")),
            "W/\"0001020304050607\""
        );
    }

    #[test]
    fn etag_differs_per_profile() {
        let hash: Vec<u8> = (0u8..16).collect();
        let t = test_track(hash, None);

        // `resolve_source` hands back the cache path it just wrote/found; its
        // filename stem *is* the cache key
        // (`{audio_hash}-{metadata_fingerprint}-{profile}`).
        let mp3_source =
            std::path::Path::new("/data/transcodes/00/0001020304050607-aabbccdd-mp3-320.mp3");
        let opus_source =
            std::path::Path::new("/data/transcodes/00/0001020304050607-eeff0011-opus-128.opus");

        let original = etag_for(&t, TranscodeProfile::Original, std::path::Path::new(""));
        let mp3 = etag_for(&t, TranscodeProfile::Mp3_320, mp3_source);
        let opus = etag_for(&t, TranscodeProfile::Opus_128, opus_source);

        assert_ne!(original, mp3);
        assert_ne!(mp3, opus);

        // Pin the actual strings: an inequality-only assertion would still pass
        // if the encoded branch silently dropped the fingerprint and just
        // suffixed the slug again, which is exactly the bug being fixed here.
        assert_eq!(mp3, "W/\"0001020304050607-aabbccdd-mp3-320\"");
        assert_eq!(opus, "W/\"0001020304050607-eeff0011-opus-128\"");
    }

    // Regression test for the fallback's failure mode: unreachable in
    // practice (`resolve_source` always returns a cache path with a
    // filename), but if `source.file_stem()` ever did return `None`, the
    // fallback must not collapse to a bare profile slug — that would make
    // every track on the same profile share one ETag and cross-serve 304s
    // between different songs.
    #[test]
    fn etag_for_encoded_profile_falls_back_to_a_per_track_key_when_source_has_no_stem() {
        let hash_a: Vec<u8> = (0u8..16).collect();
        let hash_b: Vec<u8> = (16u8..32).collect();
        let a = test_track(hash_a, None);
        let b = test_track(hash_b, None);

        let etag_a = etag_for(&a, TranscodeProfile::Mp3_320, std::path::Path::new(""));
        let etag_b = etag_for(&b, TranscodeProfile::Mp3_320, std::path::Path::new(""));

        // The bug this guards against: both would equal `W/"mp3-320"`.
        assert_ne!(etag_a, "W/\"mp3-320\"");
        assert_ne!(etag_b, "W/\"mp3-320\"");
        assert_ne!(
            etag_a, etag_b,
            "different tracks must not share a fallback ETag"
        );
        assert!(etag_a.contains("mp3-320"));
    }

    #[test]
    fn mime_prefers_the_profile_container_over_the_source_extension() {
        assert_eq!(
            mime_for_profile("/music/song.flac", TranscodeProfile::Mp3_320),
            "audio/mpeg"
        );
        assert_eq!(
            mime_for_profile("/music/song.flac", TranscodeProfile::Original),
            "audio/flac"
        );
    }

    #[test]
    fn download_filename_is_numbered_and_attributed() {
        assert_eq!(
            content_disposition_filename("Blue Monday", Some("New Order"), Some(3), "mp3"),
            "03 - New Order - Blue Monday.mp3"
        );
    }

    #[test]
    fn download_filename_omits_absent_parts() {
        assert_eq!(
            content_disposition_filename("Untitled", None, None, "opus"),
            "Untitled.opus"
        );
    }

    #[test]
    fn download_filename_strips_path_separators_and_control_characters() {
        let name = content_disposition_filename("a/b\\c:d\"e", None, None, "mp3");
        assert!(!name.contains('/'));
        assert!(!name.contains('\\'));
        assert!(!name.contains(':'));
        assert!(!name.contains('"'));
    }

    #[test]
    fn download_filename_collapses_whitespace_and_trims() {
        assert_eq!(
            content_disposition_filename("  spaced   out  ", None, None, "mp3"),
            "spaced out.mp3"
        );
    }

    #[test]
    fn download_filename_never_returns_an_empty_stem() {
        assert_eq!(
            content_disposition_filename("///", None, None, "mp3"),
            "track.mp3"
        );
    }

    #[test]
    fn extension_for_original_sanitizes_a_hostile_source_extension() {
        // A library filename is attacker-controlled by anyone who can drop a
        // file under /music; a quote in the "extension" must never reach the
        // Content-Disposition header unescaped.
        let ext = extension_for(TranscodeProfile::Original, "track.mp3\"; foo=bar");
        assert!(!ext.contains('"'));
        assert!(!ext.contains(';'));
        assert_eq!(ext, "audio");
    }

    #[test]
    fn extension_for_original_keeps_a_clean_extension() {
        assert_eq!(
            extension_for(TranscodeProfile::Original, "track.flac"),
            "flac"
        );
    }

    #[test]
    fn extension_for_encoded_profile_ignores_the_source_path_entirely() {
        // A transcoded download's container comes from the profile, never
        // from the (possibly hostile) source filename.
        assert_eq!(
            extension_for(TranscodeProfile::Mp3_320, "track.mp3\"; foo=bar"),
            "mp3"
        );
    }

    #[test]
    fn sanitize_extension_rejects_anything_outside_ascii_alphanumerics() {
        assert_eq!(sanitize_extension("mp3"), "mp3");
        assert_eq!(sanitize_extension("FLAC"), "FLAC");
        assert_eq!(sanitize_extension(""), "audio");
        assert_eq!(sanitize_extension("mp3\""), "audio");
        assert_eq!(sanitize_extension("mp3 "), "audio");
        assert_eq!(sanitize_extension("m/p3"), "audio");
    }
}
