# 01: Encoded files carry album artist and genre

**What to build:** `MP3 320` and `Opus 128` outputs gain `album_artist` (the album's artist) and `genre` (from the track's or album's tags in the genre tag category, when one exists) tags. Both fields join `TrackTags`, the encoder args and `metadata_fingerprint`, and `TrackRepository::find_tag_context` supplies them. Check whether the album's cover identity already feeds the transcode cache key; if not, add it to the fingerprint inputs so a cover change produces new bytes and a new key. Source: `spec.md`, "Server: richer encoded tags" and "Server: content version"; user stories 28, 29, 53, 54.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] The encoder args carry `album_artist` and `genre` when present (extend `args_carry_tags_as_metadata_pairs`-style tests)
- [ ] The fingerprint changes when album artist, genre or cover identity changes, and is stable otherwise
- [ ] The tag context query returns album artist and genre, without an N+1
- [ ] `mise run check` is at 0 errors and 0 warnings

## Comments
