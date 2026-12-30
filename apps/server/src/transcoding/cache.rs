use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use crate::transcoding::profile::TranscodeProfile;

/// The tag fields embedded into a transcoded file, plus the album's cover
/// identity. Kept separate from the `Track` entity so the cache layer stays
/// testable without a database.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TrackTags {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub track_no: Option<i32>,
    pub disc: Option<i32>,
    pub date: Option<String>,
    pub album_artist: Option<String>,
    pub genre: Option<String>,
    /// The album's stored cover (`albums.cover_path`, a content-addressed
    /// filename). Never written as a tag: it only feeds the fingerprint, so a
    /// cover change gives a new cache key and content version.
    pub cover: Option<String>,
}

/// Short digest of everything that ends up written into the output file's tags.
///
/// Fields are length-prefixed so that ("ab", "c") and ("a", "bc") cannot
/// produce the same digest. Each field's presence is encoded explicitly so that
/// `None` and `Some("")` produce different digests.
pub fn metadata_fingerprint(tags: &TrackTags) -> String {
    let mut hasher = Sha256::new();

    // Helper to feed presence discriminant + length-prefixed content.
    let mut feed_field = |present: bool, bytes: &[u8]| {
        hasher.update([present as u8]);
        hasher.update((bytes.len() as u64).to_le_bytes());
        hasher.update(bytes);
    };

    // Each field: presence discriminant (1 byte), then length-prefixed content.
    // This ensures None and Some("") are distinguishable.
    feed_field(
        tags.title.is_some(),
        tags.title.as_deref().unwrap_or_default().as_bytes(),
    );
    feed_field(
        tags.artist.is_some(),
        tags.artist.as_deref().unwrap_or_default().as_bytes(),
    );
    feed_field(
        tags.album.is_some(),
        tags.album.as_deref().unwrap_or_default().as_bytes(),
    );
    feed_field(
        tags.date.is_some(),
        tags.date.as_deref().unwrap_or_default().as_bytes(),
    );
    feed_field(
        tags.track_no.is_some(),
        &tags.track_no.unwrap_or(-1).to_le_bytes(),
    );
    feed_field(tags.disc.is_some(), &tags.disc.unwrap_or(-1).to_le_bytes());
    feed_field(
        tags.album_artist.is_some(),
        tags.album_artist.as_deref().unwrap_or_default().as_bytes(),
    );
    feed_field(
        tags.genre.is_some(),
        tags.genre.as_deref().unwrap_or_default().as_bytes(),
    );
    feed_field(
        tags.cover.is_some(),
        tags.cover.as_deref().unwrap_or_default().as_bytes(),
    );

    let digest = hasher.finalize();
    hex_prefix(&digest, 8)
}

/// `{audio}-{metadata}-{profile}` — immutable once written, so any change to
/// bytes, tags or encoding settings lands on a different path.
pub fn cache_key(audio_hash: &[u8], fingerprint: &str, profile: TranscodeProfile) -> String {
    format!(
        "{}-{}-{}",
        hex_prefix(audio_hash, 16),
        fingerprint,
        profile.slug()
    )
}

/// The cache key for `tags` encoded in `profile`. The transcode cache names
/// its entries by it, and it is the encoded content version, so the two
/// cannot drift.
pub fn encoded_key(audio_hash: &[u8], tags: &TrackTags, profile: TranscodeProfile) -> String {
    cache_key(audio_hash, &metadata_fingerprint(tags), profile)
}

/// Sharded one level deep so a large library does not put a million entries in
/// a single directory.
pub fn cache_path(root: &Path, key: &str, profile: TranscodeProfile) -> PathBuf {
    let shard: String = key.chars().take(2).collect();
    let ext = profile.extension().unwrap_or("bin");
    root.join(shard).join(format!("{key}.{ext}"))
}

/// Formats the first `take` bytes as hex characters (output is 2x that many hex chars).
fn hex_prefix(bytes: &[u8], take: usize) -> String {
    bytes
        .iter()
        .take(take)
        .map(|b| format!("{b:02x}"))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::transcoding::TranscodeProfile;
    use std::path::Path;

    fn tags() -> TrackTags {
        TrackTags {
            title: Some("Blue Monday".into()),
            artist: Some("New Order".into()),
            album: Some("Power, Corruption & Lies".into()),
            track_no: Some(3),
            disc: Some(1),
            date: Some("1983".into()),
            album_artist: Some("New Order".into()),
            genre: Some("Synth-pop".into()),
            cover: Some("deadbeef.jpg".into()),
        }
    }

    #[test]
    fn fingerprint_is_stable_for_identical_tags() {
        assert_eq!(metadata_fingerprint(&tags()), metadata_fingerprint(&tags()));
    }

    #[test]
    fn fingerprint_changes_when_any_field_changes() {
        let base = metadata_fingerprint(&tags());

        let mut renamed = tags();
        renamed.title = Some("Blue Monday '88".into());
        assert_ne!(metadata_fingerprint(&renamed), base);

        let mut renumbered = tags();
        renumbered.track_no = Some(4);
        assert_ne!(metadata_fingerprint(&renumbered), base);

        let mut cleared = tags();
        cleared.album = None;
        assert_ne!(metadata_fingerprint(&cleared), base);
    }

    #[test]
    fn fingerprint_changes_when_album_artist_genre_or_cover_changes() {
        let base = metadata_fingerprint(&tags());

        let mut compilation = tags();
        compilation.album_artist = Some("Various Artists".into());
        assert_ne!(metadata_fingerprint(&compilation), base);

        let mut regenred = tags();
        regenred.genre = Some("Post-punk".into());
        assert_ne!(metadata_fingerprint(&regenred), base);

        let mut no_genre = tags();
        no_genre.genre = None;
        assert_ne!(metadata_fingerprint(&no_genre), base);

        let mut recovered = tags();
        recovered.cover = Some("cafebabe.png".into());
        assert_ne!(metadata_fingerprint(&recovered), base);

        let mut uncovered = tags();
        uncovered.cover = None;
        assert_ne!(metadata_fingerprint(&uncovered), base);
    }

    #[test]
    fn fingerprint_does_not_confuse_genre_with_album_artist() {
        // Same string in a different field must not collide.
        let mut left = tags();
        left.album_artist = Some("Rock".into());
        left.genre = None;

        let mut right = tags();
        right.album_artist = None;
        right.genre = Some("Rock".into());

        assert_ne!(metadata_fingerprint(&left), metadata_fingerprint(&right));
    }

    #[test]
    fn fingerprint_does_not_confuse_field_boundaries() {
        // "ab" + "c" must not collide with "a" + "bc".
        let mut left = tags();
        left.title = Some("ab".into());
        left.artist = Some("c".into());

        let mut right = tags();
        right.title = Some("a".into());
        right.artist = Some("bc".into());

        assert_ne!(metadata_fingerprint(&left), metadata_fingerprint(&right));
    }

    #[test]
    fn cache_key_varies_by_audio_hash_profile_and_metadata() {
        let fp = metadata_fingerprint(&tags());
        let a = cache_key(&[1, 2, 3, 4], &fp, TranscodeProfile::Mp3_320);
        let b = cache_key(&[9, 9, 9, 9], &fp, TranscodeProfile::Mp3_320);
        let c = cache_key(&[1, 2, 3, 4], &fp, TranscodeProfile::Opus_128);
        let d = cache_key(&[1, 2, 3, 4], "different", TranscodeProfile::Mp3_320);

        assert_ne!(a, b);
        assert_ne!(a, c);
        assert_ne!(a, d);
    }

    #[test]
    fn cache_key_is_filename_safe() {
        let key = cache_key(
            &[0xde, 0xad],
            &metadata_fingerprint(&tags()),
            TranscodeProfile::Opus_128,
        );
        assert!(key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'));
    }

    #[test]
    fn cache_path_sharded_by_first_two_characters() {
        let key = "abcdef123456";
        let path = cache_path(
            Path::new("/data/transcodes"),
            key,
            TranscodeProfile::Mp3_320,
        );
        assert_eq!(path, Path::new("/data/transcodes/ab/abcdef123456.mp3"));
    }

    #[test]
    fn cache_path_for_short_key_still_shards() {
        let path = cache_path(Path::new("/t"), "a", TranscodeProfile::Mp3_320);
        assert_eq!(path, Path::new("/t/a/a.mp3"));
    }

    #[test]
    fn fingerprint_distinguishes_none_from_empty_string() {
        // Regression: None and Some("") must not collide.
        // The encoder produces different output for these (one omits metadata,
        // one includes it empty), so they must have distinct fingerprints.
        let mut none_title = tags();
        none_title.title = None;

        let mut empty_title = tags();
        empty_title.title = Some(String::new());

        assert_ne!(
            metadata_fingerprint(&none_title),
            metadata_fingerprint(&empty_title)
        );
    }

    #[test]
    fn fingerprint_distinguishes_none_from_empty_for_numeric_field() {
        // Regression: numeric fields must also encode presence explicitly.
        let mut none_track = tags();
        none_track.track_no = None;

        let mut zero_track = tags();
        zero_track.track_no = Some(0);

        assert_ne!(
            metadata_fingerprint(&none_track),
            metadata_fingerprint(&zero_track)
        );
    }
}
