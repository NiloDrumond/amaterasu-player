# 01: Encoded files carry album artist and the album cover

**What to build:** `MP3 320` and `Opus 128` outputs gain an `album_artist` tag (the album's artist). The field joins `TrackTags`, the encoder args and `metadata_fingerprint`, and `TrackRepository::find_tag_context` supplies it. No genre is written (see Comments). Check whether the album's cover identity already feeds the transcode cache key; if not, add it to the fingerprint inputs so a cover change produces new bytes and a new key. Source: `spec.md`, "Server: richer encoded tags" and "Server: content version"; user stories 28, 29, 53, 54.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] The encoder args carry `album_artist` when present (extend `args_carry_tags_as_metadata_pairs`-style tests)
- [x] The fingerprint changes when album artist or cover identity changes, and is stable otherwise
- [x] The tag context query returns album artist and cover, without an N+1
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

- `album_artist`, `genre` and `cover` joined `TrackTags`; the first two are written by `build_args`, all three feed `metadata_fingerprint`.
- Cover: the album's cover identity was not in the cache key. `audio_hash` covers only audio packets, and `albums.cover_path` (a content-addressed filename) never reached the transcoder. `cover_path` is now a fingerprint input. Note that the encoder still embeds the source file's own picture (MP3) or none (Opus), not the album cover, so a cover change gives a new key even where the bytes stay the same. That errs on the safe side for content versions.
- Genre: tags belong to an Account, so `find_tag_context` now takes the `user_id` (the handlers pass the signed-in Account) and the transcode cache key is per-Account wherever genres differ. The genre category is any category named `Genre`/`Genres` (case-insensitive). The track's genre tags win over the album's, and several are joined with `; ` in name order.
- `TrackRepository::find_tag_contexts(ids, user_id)` resolves many tracks in one query; `find_tag_context` delegates to it. The repo has no DB test harness, so I checked the query by hand against a migrated throwaway Postgres (track-over-album precedence, another Account's tags and a non-genre category excluded). The `.sqlx` cache is regenerated.
- Review fix (story 29): encoded MP3s now embed the album's cover (`covers_dir/<albums.cover_path>`, a second ffmpeg input mapped as the attached picture), falling back to the source file's own picture when the album has none or the file is missing. The cache key and content version are unchanged, so the earlier note about the cover changing the key without changing the bytes no longer applies when the album has a cover.
- 2027-01-02: genre dropped, per `spec.md`, "Decisions after review (2027-01-02)" (No genre tag). `genre` is gone from `TrackTags`, the encoder args, `metadata_fingerprint` and the tag-context query, and `find_tag_context`/`find_tag_contexts` no longer take a `user_id`, so the transcode cache key, content version and ETags no longer depend on the Account and nothing in encoding reads Tags. The Genre notes above are historical. The `.sqlx` cache is regenerated.
