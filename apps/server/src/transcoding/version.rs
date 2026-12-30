//! What a download is, without producing it: the content version and the
//! estimated size of `GET /api/tracks/{id}/download?profile=…`.
//!
//! The content version changes exactly when the bytes that endpoint returns
//! would change. It is derived by the same functions the download path uses
//! (the transcode cache key, the passthrough ETag basis), so the two cannot
//! drift.

use crate::db::entities::Track;
use crate::transcoding::cache::{encoded_key, TrackTags};
use crate::transcoding::profile::TranscodeProfile;

/// The content version of `track` downloaded in `profile`.
///
/// - Encoded profiles: the transcode cache key (audio hash + metadata
///   fingerprint of `tags` + profile), which is also the cache file's stem and
///   the download's ETag.
/// - `Original`: the passthrough ETag basis. `tags` are ignored, because the
///   source file is served untouched.
///
/// `tags` must come from the same Account the download will use (genre is
/// per-Account).
pub fn content_version(track: &Track, tags: &TrackTags, profile: TranscodeProfile) -> String {
    if profile.is_passthrough() {
        passthrough_version(track)
    } else {
        encoded_key(&track.audio_hash, tags, profile)
    }
}

/// The passthrough ETag basis (without the `W/"…"` wrapper): the first 8
/// bytes of the audio hash, or `{mtime}-{size}` when the hash is shorter.
/// Both halves of the fallback come from the track row, so the download's
/// ETag and the Card Listing's version cannot disagree.
pub fn passthrough_version(track: &Track) -> String {
    if track.audio_hash.len() >= 8 {
        track
            .audio_hash
            .iter()
            .take(8)
            .map(|b| format!("{b:02x}"))
            .collect()
    } else {
        let mtime = track
            .file_modified_at
            .map(|t| t.timestamp())
            .unwrap_or_default();
        let size = track.file_size_bytes.unwrap_or(0);
        format!("{mtime}-{size}")
    }
}

/// Estimated download size in bytes for `track` in `profile`.
///
/// Encoded profiles: duration times the profile's bitrate, plus a fixed
/// allowance for what the bitrate does not cover (ID3 tags and the copied
/// cover for MP3, Ogg pages and comments for Opus). `Original`: the source
/// file's size, or its duration times its bitrate when the size is unknown.
pub fn estimated_bytes(track: &Track, profile: TranscodeProfile) -> u64 {
    let duration_ms = u64::try_from(track.duration_ms).unwrap_or(0);
    let bits_per_second = match profile.bitrate_kbps() {
        Some(kbps) => u64::from(kbps) * 1000,
        None => {
            if let Some(size) = track.file_size_bytes.and_then(|s| u64::try_from(s).ok()) {
                return size;
            }
            track
                .bitrate
                .and_then(|b| u64::try_from(b).ok())
                .unwrap_or(0)
        }
    };
    (duration_ms * bits_per_second).div_ceil(8_000) + overhead_bytes(profile)
}

fn overhead_bytes(profile: TranscodeProfile) -> u64 {
    match profile {
        TranscodeProfile::Original => 0,
        TranscodeProfile::Mp3_320 => 256 * 1024,
        TranscodeProfile::Opus_128 => 16 * 1024,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::transcoding::encoder::{EncodeFuture, EncodeRequest, Encoder};
    use crate::transcoding::TranscodeService;
    use chrono::{TimeZone, Utc};
    use std::sync::Arc;
    use uuid::Uuid;

    fn track() -> Track {
        let now = Utc::now();
        Track {
            id: Uuid::nil(),
            audio_hash: (0u8..32).collect(),
            album_id: None,
            file_path: "/music/a/song.flac".into(),
            title: "Song".into(),
            sort_title: "song".into(),
            artist_id: None,
            disc: Some(1),
            track_no: Some(3),
            date: None,
            composer: None,
            comment: None,
            original_title: None,
            original_artist: None,
            original_album: None,
            format: "flac".into(),
            codec: "flac".into(),
            duration_ms: 60_000,
            bitrate: Some(900_000),
            sample_rate: None,
            channels: None,
            file_size_bytes: Some(6_750_000),
            file_modified_at: None,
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

    fn tags() -> TrackTags {
        TrackTags {
            title: Some("Song".into()),
            artist: Some("Artist".into()),
            album: Some("Album".into()),
            track_no: Some(3),
            disc: Some(1),
            date: Some("2020-01-01".into()),
            album_artist: Some("Album Artist".into()),
            genre: Some("Jazz".into()),
            cover: Some("cover-abc.jpg".into()),
        }
    }

    struct StubEncoder;

    impl Encoder for StubEncoder {
        fn encode<'a>(&'a self, req: &'a EncodeRequest) -> EncodeFuture<'a> {
            Box::pin(async move {
                tokio::fs::write(&req.dst, b"encoded").await?;
                Ok(())
            })
        }
    }

    #[tokio::test]
    async fn encoded_version_is_the_cache_entry_the_download_serves() {
        let dir = tempfile::tempdir().unwrap();
        let service = TranscodeService::new(
            dir.path().to_path_buf(),
            dir.path().join("covers"),
            Arc::new(StubEncoder),
            1,
        );
        let src = dir.path().join("song.flac");
        std::fs::write(&src, b"source").unwrap();
        let mut t = track();
        t.file_path = src.to_str().unwrap().into();
        let tags = tags();

        for profile in [TranscodeProfile::Mp3_320, TranscodeProfile::Opus_128] {
            let served = service
                .ensure(
                    std::path::Path::new(&t.file_path),
                    &t.audio_hash,
                    &tags,
                    profile,
                )
                .await
                .unwrap();
            let stem = served.file_stem().unwrap().to_str().unwrap();
            assert_eq!(content_version(&t, &tags, profile), stem);
        }
    }

    #[test]
    fn original_version_is_the_audio_hash_prefix() {
        let t = track();
        assert_eq!(
            content_version(&t, &tags(), TranscodeProfile::Original),
            "0001020304050607"
        );
    }

    #[test]
    fn original_version_falls_back_to_mtime_and_size_for_a_short_hash() {
        let mut t = track();
        t.audio_hash = vec![1, 2, 3];
        let mtime = Utc.with_ymd_and_hms(2024, 6, 15, 10, 30, 0).unwrap();
        t.file_modified_at = Some(mtime);
        t.file_size_bytes = Some(4096);
        assert_eq!(
            content_version(&t, &tags(), TranscodeProfile::Original),
            format!("{}-4096", mtime.timestamp())
        );
    }

    #[test]
    fn version_changes_with_audio_for_every_profile() {
        let base = track();
        let mut other = track();
        other.audio_hash = (100u8..132).collect();
        for profile in TranscodeProfile::ALL {
            assert_ne!(
                content_version(&base, &tags(), profile),
                content_version(&other, &tags(), profile),
                "{profile:?}"
            );
        }
    }

    #[test]
    fn encoded_version_changes_with_every_tag_and_the_cover() {
        let t = track();
        let base = tags();
        let edits: Vec<(&str, fn(&mut TrackTags))> = vec![
            ("title", |g| g.title = Some("Other".into())),
            ("artist", |g| g.artist = Some("Other".into())),
            ("album", |g| g.album = Some("Other".into())),
            ("track_no", |g| g.track_no = Some(4)),
            ("disc", |g| g.disc = Some(2)),
            ("date", |g| g.date = None),
            ("album_artist", |g| g.album_artist = None),
            ("genre", |g| g.genre = Some("Rock".into())),
            ("cover", |g| g.cover = Some("cover-def.jpg".into())),
        ];
        for profile in [TranscodeProfile::Mp3_320, TranscodeProfile::Opus_128] {
            let before = content_version(&t, &base, profile);
            for (name, edit) in &edits {
                let mut changed = base.clone();
                edit(&mut changed);
                assert_ne!(
                    before,
                    content_version(&t, &changed, profile),
                    "{profile:?} ignored {name}"
                );
            }
        }
    }

    #[test]
    fn version_changes_with_profile() {
        let t = track();
        let versions: std::collections::HashSet<String> = TranscodeProfile::ALL
            .into_iter()
            .map(|p| content_version(&t, &tags(), p))
            .collect();
        assert_eq!(versions.len(), 3);
    }

    #[test]
    fn original_version_ignores_tags_because_the_bytes_do_not_change() {
        let t = track();
        let mut changed = tags();
        changed.title = Some("Other".into());
        changed.cover = None;
        assert_eq!(
            content_version(&t, &tags(), TranscodeProfile::Original),
            content_version(&t, &changed, TranscodeProfile::Original)
        );
    }

    #[test]
    fn version_ignores_fields_that_never_reach_the_file() {
        let base = track();
        let mut other = track();
        other.file_path = "/music/moved/song.flac".into();
        other.composer = Some("Someone".into());
        other.duration_ms = 1;
        other.file_size_bytes = Some(1);
        other.metadata_modified_at = Some(Utc::now());
        for profile in TranscodeProfile::ALL {
            assert_eq!(
                content_version(&base, &tags(), profile),
                content_version(&other, &tags(), profile),
                "{profile:?}"
            );
        }
    }

    #[test]
    fn estimated_bytes_for_mp3_320_is_bitrate_times_duration_plus_tag_allowance() {
        // 60 s at 320 kbit/s = 2,400,000 bytes, plus 256 KiB for ID3 and cover.
        assert_eq!(
            estimated_bytes(&track(), TranscodeProfile::Mp3_320),
            2_400_000 + 262_144
        );
    }

    #[test]
    fn estimated_bytes_for_opus_128_is_bitrate_times_duration_plus_container_allowance() {
        // 60 s at 128 kbit/s = 960,000 bytes, plus 16 KiB for Ogg pages and tags.
        assert_eq!(
            estimated_bytes(&track(), TranscodeProfile::Opus_128),
            960_000 + 16_384
        );
    }

    #[test]
    fn estimated_bytes_for_original_is_the_file_size() {
        assert_eq!(
            estimated_bytes(&track(), TranscodeProfile::Original),
            6_750_000
        );
    }

    #[test]
    fn estimated_bytes_for_original_without_a_size_uses_the_source_bitrate() {
        let mut t = track();
        t.file_size_bytes = None;
        // 60 s at 900,000 bit/s.
        assert_eq!(estimated_bytes(&t, TranscodeProfile::Original), 6_750_000);
        t.bitrate = None;
        assert_eq!(estimated_bytes(&t, TranscodeProfile::Original), 0);
    }
}
