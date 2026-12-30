use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::process::Stdio;

use tokio::process::Command;

use crate::transcoding::cache::TrackTags;
use crate::transcoding::profile::TranscodeProfile;

#[derive(Debug, Clone)]
pub struct EncodeRequest {
    pub src: PathBuf,
    pub dst: PathBuf,
    pub profile: TranscodeProfile,
    pub tags: TrackTags,
    /// The album's cover image on disk. Embedded instead of the source file's
    /// own picture when the profile carries pictures.
    pub cover: Option<PathBuf>,
}

pub type EncodeFuture<'a> = Pin<Box<dyn Future<Output = anyhow::Result<()>> + Send + 'a>>;

/// Object-safe so `TranscodeService` can hold `Arc<dyn Encoder>` and tests can
/// substitute a fake without spawning processes.
pub trait Encoder: Send + Sync + 'static {
    fn encode<'a>(&'a self, req: &'a EncodeRequest) -> EncodeFuture<'a>;
}

pub struct FfmpegEncoder {
    binary: String,
}

impl FfmpegEncoder {
    pub fn new() -> Self {
        Self {
            binary: std::env::var("FFMPEG_BINARY").unwrap_or_else(|_| "ffmpeg".to_string()),
        }
    }
}

impl Default for FfmpegEncoder {
    fn default() -> Self {
        Self::new()
    }
}

impl Encoder for FfmpegEncoder {
    fn encode<'a>(&'a self, req: &'a EncodeRequest) -> EncodeFuture<'a> {
        Box::pin(async move {
            let args = build_args(req);
            let output = Command::new(&self.binary)
                .args(&args)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::piped())
                // If the calling future is dropped (client disconnect, cancelled
                // request) while ffmpeg is still running, this kills the child
                // instead of leaving it to keep writing the abandoned temp file.
                .kill_on_drop(true)
                .output()
                .await
                .map_err(|e| anyhow::anyhow!("failed to spawn {}: {e}", self.binary))?;

            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr);
                // ffmpeg is verbose; the tail carries the actual diagnosis.
                let tail: String = stderr
                    .lines()
                    .rev()
                    .take(5)
                    .collect::<Vec<_>>()
                    .into_iter()
                    .rev()
                    .collect::<Vec<_>>()
                    .join("\n");
                anyhow::bail!("ffmpeg exited with {}: {tail}", output.status);
            }
            Ok(())
        })
    }
}

/// `-map_metadata -1` drops whatever the source carried so the tags we write
/// are the only ones present; the library database, not the file, is the
/// source of truth for metadata.
///
/// A profile that carries pictures embeds the album's cover when there is one
/// (a second input), and otherwise the source file's own picture, if any.
pub fn build_args(req: &EncodeRequest) -> Vec<String> {
    let mut args: Vec<String> = vec![
        "-nostdin".into(),
        "-y".into(),
        "-loglevel".into(),
        "error".into(),
        "-i".into(),
        req.src.to_string_lossy().into_owned(),
    ];

    let picture = if !req.profile.carries_picture() {
        None
    } else if let Some(cover) = &req.cover {
        args.push("-i".into());
        args.push(cover.to_string_lossy().into_owned());
        Some("1:v:0")
    } else {
        Some("0:v:0?")
    };
    args.extend(["-map".into(), "0:a:0".into()]);
    if let Some(picture) = picture {
        args.extend(["-map".into(), picture.into()]);
    }
    args.extend(["-map_metadata".into(), "-1".into()]);

    args.extend(req.profile.ffmpeg_args().iter().map(|s| s.to_string()));

    let mut meta = |key: &str, value: String| {
        args.push("-metadata".into());
        args.push(format!("{key}={value}"));
    };

    if let Some(v) = req.tags.title.as_deref() {
        meta("title", v.to_string());
    }
    if let Some(v) = req.tags.artist.as_deref() {
        meta("artist", v.to_string());
    }
    if let Some(v) = req.tags.album.as_deref() {
        meta("album", v.to_string());
    }
    if let Some(v) = req.tags.date.as_deref() {
        meta("date", v.to_string());
    }
    if let Some(v) = req.tags.track_no {
        meta("track", v.to_string());
    }
    if let Some(v) = req.tags.disc {
        meta("disc", v.to_string());
    }
    // ffmpeg maps `album_artist` to ID3 TPE2 and to the Vorbis ALBUMARTIST
    // comment, the field players group albums by.
    if let Some(v) = req.tags.album_artist.as_deref() {
        meta("album_artist", v.to_string());
    }
    if let Some(v) = req.tags.genre.as_deref() {
        meta("genre", v.to_string());
    }

    args.push(req.dst.to_string_lossy().into_owned());
    args
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::transcoding::profile::TranscodeProfile;
    use std::path::PathBuf;

    fn req(profile: TranscodeProfile) -> EncodeRequest {
        EncodeRequest {
            src: PathBuf::from("/music/a.flac"),
            dst: PathBuf::from("/data/transcodes/ab/key.mp3"),
            profile,
            tags: TrackTags {
                title: Some("Song".into()),
                artist: Some("Artist".into()),
                album: Some("Album".into()),
                track_no: Some(2),
                disc: Some(1),
                date: Some("1999".into()),
                album_artist: Some("Various Artists".into()),
                genre: Some("Shoegaze".into()),
                cover: Some("abc123.jpg".into()),
            },
            cover: None,
        }
    }

    fn maps(args: &[String]) -> Vec<String> {
        args.windows(2)
            .filter(|w| w[0] == "-map")
            .map(|w| w[1].clone())
            .collect()
    }

    #[test]
    fn args_overwrite_without_prompting_and_stay_quiet() {
        let args = build_args(&req(TranscodeProfile::Mp3_320));
        assert!(args.contains(&"-y".to_string()));
        assert!(args.contains(&"-nostdin".to_string()));
    }

    #[test]
    fn args_place_input_before_profile_args_and_output_last() {
        let args = build_args(&req(TranscodeProfile::Mp3_320));
        let i = args.iter().position(|a| a == "-i").unwrap();
        assert_eq!(args[i + 1], "/music/a.flac");

        let codec = args.iter().position(|a| a == "libmp3lame").unwrap();
        assert!(i < codec, "input must precede output-side args");

        assert_eq!(args.last().unwrap(), "/data/transcodes/ab/key.mp3");
    }

    #[test]
    fn args_include_profile_arguments_verbatim() {
        let args = build_args(&req(TranscodeProfile::Opus_128));
        for expected in TranscodeProfile::Opus_128.ffmpeg_args() {
            assert!(args.contains(&expected.to_string()), "missing {expected}");
        }
    }

    #[test]
    fn args_carry_tags_as_metadata_pairs() {
        let args = build_args(&req(TranscodeProfile::Mp3_320));
        let joined = args.join(" ");
        assert!(joined.contains("title=Song"));
        assert!(joined.contains("artist=Artist"));
        assert!(joined.contains("album=Album"));
        assert!(joined.contains("track=2"));
        assert!(joined.contains("disc=1"));
        assert!(joined.contains("date=1999"));
        assert!(joined.contains("album_artist=Various Artists"));
        assert!(joined.contains("genre=Shoegaze"));
    }

    #[test]
    fn args_omit_album_artist_and_genre_when_absent() {
        let mut r = req(TranscodeProfile::Opus_128);
        r.tags.album_artist = None;
        r.tags.genre = None;
        let joined = build_args(&r).join(" ");
        assert!(!joined.contains("album_artist="));
        assert!(!joined.contains("genre="));
    }

    #[test]
    fn args_never_write_the_cover_identity_as_a_tag() {
        // The cover identity only keys the cache; it is not a text tag.
        let joined = build_args(&req(TranscodeProfile::Mp3_320)).join(" ");
        assert!(!joined.contains("abc123.jpg"));
    }

    #[test]
    fn mp3_embeds_the_album_cover_when_there_is_one() {
        let mut r = req(TranscodeProfile::Mp3_320);
        r.cover = Some(PathBuf::from("/data/covers/abc123.jpg"));
        let args = build_args(&r);

        let inputs: Vec<&String> = args
            .windows(2)
            .filter(|w| w[0] == "-i")
            .map(|w| &w[1])
            .collect();
        assert_eq!(inputs, ["/music/a.flac", "/data/covers/abc123.jpg"]);
        assert_eq!(maps(&args), ["0:a:0", "1:v:0"]);
        assert!(args.contains(&"attached_pic".to_string()));
    }

    #[test]
    fn mp3_falls_back_to_the_source_picture_without_an_album_cover() {
        let args = build_args(&req(TranscodeProfile::Mp3_320));
        assert_eq!(args.iter().filter(|a| *a == "-i").count(), 1);
        assert_eq!(maps(&args), ["0:a:0", "0:v:0?"]);
    }

    #[test]
    fn opus_never_carries_a_picture() {
        let mut r = req(TranscodeProfile::Opus_128);
        r.cover = Some(PathBuf::from("/data/covers/abc123.jpg"));
        let args = build_args(&r);
        assert_eq!(args.iter().filter(|a| *a == "-i").count(), 1);
        assert_eq!(maps(&args), ["0:a:0"]);
        assert!(args.contains(&"-vn".to_string()));
    }

    #[test]
    fn args_clear_source_tags_before_writing_our_own() {
        let args = build_args(&req(TranscodeProfile::Mp3_320));
        let i = args.iter().position(|a| a == "-map_metadata").unwrap();
        assert_eq!(args[i + 1], "-1");
    }

    #[test]
    fn absent_tags_are_omitted_rather_than_written_empty() {
        let mut r = req(TranscodeProfile::Mp3_320);
        r.tags.album = None;
        r.tags.disc = None;
        let joined = build_args(&r).join(" ");
        assert!(!joined.contains("album="));
        assert!(!joined.contains("disc="));
        assert!(joined.contains("title=Song"));
    }

    // Exercises the real binary. Ignored by default so the suite does not
    // depend on ffmpeg being installed; run explicitly in CI and locally.
    #[tokio::test]
    #[ignore = "requires the ffmpeg binary"]
    async fn ffmpeg_encodes_a_wav_fixture_to_mp3() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("in.wav");
        let dst = dir.path().join("out.mp3");
        std::fs::write(&src, silent_wav(1)).unwrap();

        let encoder = FfmpegEncoder::new();
        let request = EncodeRequest {
            src,
            dst: dst.clone(),
            profile: TranscodeProfile::Mp3_320,
            tags: TrackTags {
                title: Some("Fixture".into()),
                ..Default::default()
            },
            cover: None,
        };
        encoder
            .encode(&request)
            .await
            .expect("encode should succeed");

        let bytes = std::fs::read(&dst).unwrap();
        assert!(bytes.len() > 512, "output suspiciously small");
        // ID3v2 header, since -id3v2_version 3 is requested.
        assert_eq!(&bytes[..3], b"ID3");
    }

    #[tokio::test]
    #[ignore = "requires the ffmpeg binary"]
    async fn ffmpeg_reports_failure_for_a_non_audio_input() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("in.wav");
        let dst = dir.path().join("out.mp3");
        std::fs::write(&src, b"this is not audio").unwrap();

        let encoder = FfmpegEncoder::new();
        let request = EncodeRequest {
            src,
            dst,
            profile: TranscodeProfile::Mp3_320,
            tags: TrackTags::default(),
            cover: None,
        };
        assert!(encoder.encode(&request).await.is_err());
    }

    /// Minimal 8kHz mono 16-bit PCM WAV of `seconds` of silence.
    #[cfg(test)]
    fn silent_wav(seconds: u32) -> Vec<u8> {
        const RATE: u32 = 8000;
        let samples = RATE * seconds;
        let data_len = samples * 2;
        let mut w = Vec::new();
        w.extend_from_slice(b"RIFF");
        w.extend_from_slice(&(36 + data_len).to_le_bytes());
        w.extend_from_slice(b"WAVEfmt ");
        w.extend_from_slice(&16u32.to_le_bytes());
        w.extend_from_slice(&1u16.to_le_bytes()); // PCM
        w.extend_from_slice(&1u16.to_le_bytes()); // mono
        w.extend_from_slice(&RATE.to_le_bytes());
        w.extend_from_slice(&(RATE * 2).to_le_bytes()); // byte rate
        w.extend_from_slice(&2u16.to_le_bytes()); // block align
        w.extend_from_slice(&16u16.to_le_bytes()); // bits
        w.extend_from_slice(b"data");
        w.extend_from_slice(&data_len.to_le_bytes());
        w.resize(w.len() + data_len as usize, 0);
        w
    }
}
