# Card Sync: the library on a Snowsky Echo Nano

**Status:** ready-for-agent

## Problem Statement

I own a Snowsky Echo Nano, a small portable player with no network. It plays whatever sits on its microSD card (up to 256 GB) and browses it by tags (Artist, Album, Genre) or by folder. I want my Amaterasu library on it, but today the only way is to copy files by hand.

- My originals are mostly lossless, too big for the card, and sometimes in formats or sample rates the Nano does not decode well. The server can produce `MP3 320`, but only one track at a time, as a Download in the app or the browser.
- My library has more than 8,192 tracks, and the Nano indexes at most 8,192. Copying everything is therefore impossible, and I have no way to say which part of the library should be on the card or to see whether a choice fits.
- My playlists exist only on the server. Since firmware V2.0.0 the Nano reads M3U playlists, but nothing produces playlist files the Nano can follow.
- Each time the library changes (new albums, fixed tags, edited playlists), I would have to work out by hand what to add, replace and delete on the card.
- The `MP3 320` files the server makes carry only title, artist, album, date, track and disc. There is no album artist. The Nano groups albums by that tag, so a compilation splits into one "artist" per track.

## Solution

`amaterasu-sync` is a small desktop command-line tool in the Rust workspace. I run it on my computer with the Nano's microSD card mounted. It signs in to my Server as my Account, reads the Card Selection saved on the card, and makes the card match it:

- Every selected track is on the card as an `MP3 320` file, carrying full tags and embedded cover art, in a predictable `Music/<Album Artist>/<Album>/<Disc-Track Title>.mp3` tree that is safe for FAT32 and exFAT.
- Every selected playlist is on the card as an M3U file the Nano can open. Its tracks are on the card too, even when their albums are not selected.
- A second run copies only what changed: new tracks, tracks whose audio or tags changed, and renamed paths. It deletes what left the selection and never touches files it did not write.
- A dry run shows what would happen: tracks to add, replace, move and delete, the bytes needed against free space, and the track count against the Nano's 8,192 limit. A sync that would exceed either limit refuses to start and says by how much and why.
- An interrupted sync (card pulled, laptop asleep, network lost) resumes where it stopped, and never leaves a half-written file the Nano would index.

The Card Selection is built from things I already curate in the web UI: album collections (filter-based), playlists (manual or dynamic), my favourites, and individual albums or artists. To change what is on the Nano, I add an album to my "Echo Nano" collection in the web UI and re-run the sync. No new UI is needed for v1.

Separately, the server's encoded profiles gain an album artist tag, which also improves every Download.

## User Stories

### Getting started

1. As a listener, I want to point `amaterasu-sync` at my Server address and sign in with my email and password, so that the tool can read my library and playlists as my Account.
2. As a listener, I want the tool to remember my session on my computer (not on the card), so that I don't type my password every sync, and so that losing the card does not leak a credential.
3. As a listener, I want a clear error when the session has expired or been revoked, and a prompt to sign in again, so that a sync never fails mysteriously.
4. As a listener, I want to initialise a blank card with a single command naming the player model (`echo-nano`), so that the tool knows the Nano's limits and playlist rules.
5. As a listener, I want the card to remember which Server and Account it was synced from, so that I can't accidentally merge two libraries onto one card.
6. As a listener, I want a clear refusal, with an explicit override, when I run the sync on a card that belongs to a different Server or Account, so that one mistake does not wipe a card.

### Choosing what goes on the card

7. As a listener, I want to add an album collection to the Card Selection by name, so that I can curate the card from the web UI I already use.
8. As a listener, I want to add a playlist (manual or dynamic) to the Card Selection by name, so that the playlist and its tracks end up on the card.
9. As a listener, I want to add "my favourites" to the Card Selection, so that every track I've hearted comes along.
10. As a listener, I want to add individual albums or artists to the Card Selection, so that I can make one-off additions without editing a collection.
11. As a listener, I want to remove any entry from the Card Selection, so that the next sync takes it off the card.
12. As a listener, I want to list the Card Selection with each entry's track count and estimated size, so that I can see what is eating the budget.
13. As a listener, I want the Card Selection to keep naming a collection or playlist after I rename it on the server, so that renames don't silently drop content from the card.
14. As a listener, I want a clear warning when a selected collection or playlist no longer exists on the server, so that I know why tracks are about to leave the card.
15. As a listener, I want a track picked by several entries (an album and a playlist, say) stored and counted once, so that overlap costs nothing.
16. As a listener, I want a dynamic album collection or playlist resolved fresh at each sync, so that "albums added this year" stays current without my intervention.

### Planning and limits

17. As a listener, I want a dry run that lists tracks to add, replace, move and delete, with totals, so that I can check a sync before it touches the card.
18. As a listener, I want the dry run to compare the planned track count against the Nano's 8,192-track limit, so that I know whether the selection will be fully indexed.
19. As a listener, I want the dry run to compare the planned bytes against the card's free space, counting space that deletions will free, so that I know whether it fits.
20. As a listener, I want a sync that would exceed either limit to refuse before writing anything, with the overage spelled out, so that I never end up with a half-filled card.
21. As a listener, I want sizes estimated from track durations and the profile's bitrate before anything is transcoded, so that planning is instant even for thousands of tracks.
22. As a listener, I want to be told about tracks that are missing on the server (deleted, or source file gone), with the sync carrying on without them, so that one broken file does not block the whole card.

### Syncing tracks

23. As a listener, I want each selected track written as `MP3 320`, so that the selection fits the card and plays on the Nano.
24. As a listener, I want to optionally choose `Original` for a card, so that a smaller, lossless selection can be kept bit-perfect.
25. As a listener, I want files laid out as `Music/<Album Artist>/<Album (Year)>/<Disc-Track - Title>.mp3`, so that folder browsing on the Nano is also tidy.
26. As a listener, I want path components cleaned for FAT32/exFAT (no `<>:"/\|?*`, no trailing dots or spaces, length-capped), so that no file fails to write or gets mangled.
27. As a listener, I want two tracks whose cleaned paths collide (including case-only differences, since exFAT is case-insensitive) to get distinct names deterministically, so that neither overwrites the other and re-syncs don't flip-flop.
28. As a listener, I want each file to carry title, artist, album artist, album, date, track and disc tags, so that the Nano's Artist and Album menus group correctly.
29. As a listener, I want each file to embed its album's cover art, so that the files are complete if I move them to another player.
30. As a listener, I want a re-sync to skip a track whose audio, tags, cover and profile are unchanged, so that a re-sync of an unchanged library copies zero bytes.
31. As a listener, I want a track whose tags I fixed in the web UI to be replaced on the next sync, so that the Nano shows the corrected metadata.
32. As a listener, I want a track whose path changed but whose content did not to be moved on the card rather than downloaded again, so that small renames are cheap.
33. As a listener, I want tracks that left the selection deleted from the card, along with any folders left empty, so that the card doesn't fill with leftovers.
34. As a listener, I want files I put on the card myself, outside the tool's knowledge, never modified or deleted, so that the tool is safe to use on a card that holds other things.
35. As a listener, I want downloads to run a few at a time (configurable), so that a large first sync finishes in reasonable time without overloading my Server's transcoder.
36. As a listener, I want progress shown as tracks done/total, bytes written and an ETA, so that I know a multi-hour first sync is moving.

### Robustness

37. As a listener, I want each file written to a temporary name and renamed into place only when complete, so that the Nano never indexes a truncated MP3.
38. As a listener, I want the card's record of what it holds updated as each file lands, so that an interrupted sync resumes without redoing finished work.
39. As a listener, I want leftover temporary files from an interrupted run cleaned up at the start of the next one, so that they don't waste space.
40. As a listener, I want a transient network error retried a few times before a track is reported as failed, so that one blip doesn't fail a long sync.
41. As a listener, I want the sync to finish with a summary (added, replaced, moved, deleted, failed, skipped as missing), so that I know exactly what happened.
42. As a listener, I want a non-zero exit code when anything failed, so that I can script the sync.
43. As a listener, I want the tool to notice when the card's files were changed behind its back (a tool-owned file deleted or altered by hand), so that it restores them rather than trusting a stale record.

### Playlists on the Nano

44. As a listener, I want each selected playlist written as an M3U file in the location and format the Nano's firmware reads, so that it appears in the Nano's playlist menu.
45. As a listener, I want playlist entries in the playlist's order, so that the Nano plays them as I arranged them.
46. As a listener, I want playlist entries to point at the same files the album tree uses, so that a track in an album and a playlist exists once on the card.
47. As a listener, I want playlist files rewritten when a playlist's contents or order change, and deleted when the playlist leaves the selection, so that the card's playlists always match the server.
48. As a listener, I want playlist file names cleaned like track paths, and made unique, so that two playlists with similar names both appear.
49. As a listener, I want to be warned when a playlist exceeds whatever entry limit the Nano is found to have, so that I know why it gets cut off.
50. As a listener, I want a single setting to switch the playlist format (location, extension, path style), so that a firmware change does not require a new release of the tool.

### Server side

51. As a listener, I want one request that gives the tool every track (with its card path, content version and estimated size) and every playlist for my Card Selection, so that planning takes one round trip, not thousands.
52. As a listener, I want card paths computed by the server, from the same tag data it writes into the files, so that folder names and tags never disagree.
53. As a listener, I want the content version to change exactly when the downloaded bytes would change (audio, tags, cover or profile), so that the tool's skip and replace decisions are right.
54. As a listener using Downloads in the app, I want album artist in my `MP3 320` and `Opus 128` downloads too, so that every encoded file is better tagged.

## Implementation Decisions

### Vocabulary (to add to the glossary when this lands)

- **Card**: a storage medium for a portable player with no network, such as the Echo Nano's microSD card, that `amaterasu-sync` keeps in step with part of one Account's library on one Server. It is not a device in the app's sense: it has no session, no Outbox and no Downloads.
- **Player model**: the named set of rules a Card follows. `echo-nano` is the first: an 8,192-track limit, FAT32/exFAT path rules, and its M3U style. New players are new models, not new code paths.
- **Card Selection**: the list of sources whose tracks belong on the Card. Each entry is an album collection, a playlist, favourites, an album or an artist. It is saved on the Card.
- **Card Listing**: the server's answer for a Card Selection: every resolved track with its card path, content version and estimated size, plus every selected playlist as an ordered list of track ids.
- **Card Manifest**: the tool's record, on the Card, of every file it wrote, with that file's track id, card path, content version, size and write time. Files absent from the Card Manifest are not the tool's and are never touched.

### Modules

- **New workspace crate: `amaterasu-sync` (binary + library).** A deep module whose public surface is about one function: run a sync of a Card against a `ServerApi`, with options (dry run, concurrency, profile override, adopt-foreign-card), returning a report. Internally:
  - A **planner**, a pure function of (Card Listing, Card Manifest, files observed on the Card, Player model) that returns a plan of `Add`, `Replace`, `Move`, `Delete` and `WritePlaylist`/`DeletePlaylist` actions plus a budget check (track count, bytes). It contains no IO, and it is where most of the logic and the tests live.
  - An **executor** that applies a plan through two small boundaries: the `ServerApi` (fetch Card Listing, stream a track download) and the Card filesystem (a directory root).
  - An **M3U writer** driven by the Player model's playlist style.
  - **CLI parsing and session storage.** The session is kept in the user's config directory, keyed by Server identity. Commands are roughly `login`, `init --model echo-nano`, `select add/remove/list`, `sync [--dry-run]` and `status`.
- **`ServerApi` trait.** The seam between the sync engine and HTTP. The real implementation calls the Server with `Authorization: Bearer <session>` (see ADR 0002); tests use an in-memory fake.
- **Server: new Card Listing endpoint.** An authenticated `POST` under the API that takes a Card Selection and a profile and returns the Card Listing for the calling Account. It resolves selection entries by id. Collections and dynamic playlists are compiled with the existing filter compiler, and favourites come from the favourites repository. It de-duplicates tracks, excludes soft-deleted tracks, and reports entries that no longer exist. The response also carries the Server's `instanceId`, so the tool can bind the Card to its Server.
- **Server: card path builder.** A pure function from a track's tag context (album artist, album, year, disc, track number, title, artist) plus the Player model's path rules to a relative card path, including FAT/exFAT sanitising, per-component and total length caps, and deterministic collision resolution. Collisions are resolved over the whole listing, because two tracks can only collide when they are considered together; the suffix comes from a short track-id prefix, so it is stable across syncs. It lives on the server so that paths and embedded tags always come from the same tag context.
- **Server: content version.** A string per track and profile that changes exactly when the bytes `/download?profile=…` would return change. For encoded profiles that is the existing transcode cache key (audio hash + metadata fingerprint + profile), with the album's cover identity added to the fingerprint inputs if it is not already one of them. For `Original` it is the existing passthrough ETag basis (the audio-hash prefix, or mtime and size).
- **Server: richer encoded tags.** The encoder's tag set and the transcode metadata fingerprint gain `album_artist` (from the album's artist). No genre is written: genre would come from the app's Tags, which belong to each Account, and that would make the transcode cache and ETags per Account (decided 2027-01-02, see Decisions after review). Adding fields to the fingerprint invalidates existing transcode cache entries by design, which the cache already treats as normal. Existing Downloads keep their bytes. This is the only change to existing behaviour, and it benefits the app's Downloads as well.
- **Downloading** uses the existing `GET /api/tracks/{id}/download?profile=mp3-320` unchanged. The tool takes the file name from the Card Listing, not from `Content-Disposition`.

### Card layout (Player model `echo-nano`)

- `Music/…`: the tool's audio tree.
- Playlists: by default, `.m3u` files at the Card root, entries relative to the Card root with `/` separators (`Music/Artist/Album/01-01 - Title.mp3`), UTF-8, `#EXTM3U` header and `#EXTINF:<seconds>,<artist> - <title>` lines. Every one of these choices sits behind the model's playlist style (location, extension `.m3u`/`.m3u8`, separator, relative base, BOM), because FiiO has not documented the format and it has to be confirmed on the device (see Further Notes).
- `.amaterasu/`: the Card Manifest and the Card Selection, both JSON. It also records the Card's binding: Server `instanceId`, Account id, Player model, profile and schema version. Writes are atomic (temp file + rename). The dot-folder keeps it out of the Nano's way, but the Nano may still list it in folder view, which is acceptable.
- Temporary files use a `.part` suffix inside `.amaterasu/tmp/`, not next to the target, so the Nano's scanner never sees a partial MP3. They are renamed across directories on the same filesystem.

### Sync semantics

- The Card is a mirror of the Card Selection, limited to files in the Card Manifest. A track in the listing but not in the manifest is `Add`. One in both with a different content version is `Replace`. One with the same version but a different path is `Move`. One in the manifest but not in the listing is `Delete`.
- Before planning, the tool checks each manifest entry's file for existence and size. A missing or wrong-sized file is planned as `Add` again, so hand-deleted files are restored.
- Budget: `final_track_count ≤ model.track_limit` (8,192) and `bytes_to_write − bytes_freed ≤ free_space − safety_margin`. If either fails, nothing is written. The error names the overage and the largest selection entries.
- Order of execution: deletes first (to free space), then moves, then adds and replaces, then playlists last, so a playlist never points at a file that is not there yet. The manifest is saved after each file action.
- Playlists include only tracks that made it onto the Card. Entries for missing or failed tracks are omitted, and the report lists them.

### API contract sketch (shape only)

Card Listing request: `{ profile, selection: [{ kind: "collection" | "playlist" | "favorites" | "album" | "artist", id? }] }`.
Card Listing response: `{ instanceId, profile, tracks: [{ trackId, path, version, durationMs, estimatedBytes }], playlists: [{ playlistId, name, fileName, trackIds: [...] }], missingEntries: [{ kind, id }] }`.

The path rules are parameterised by Player model, so the request may carry the model name. For v1 the only model is `echo-nano`.

### Decisions after review (2027-01-02)

- **No genre tag.** The app's Tags belong to each Account, so a genre taken from them made the transcode cache key and the ETag differ per Account, for streaming too. The Nano does nothing useful with genre, so encoded files carry no genre and nothing in encoding reads Tags.
- **Altered files are detected by existence and size only.** A same-size hand edit goes unnoticed. This narrows story 43, and it is accepted: hashing every file on every sync is not worth it.
- **A colliding track with a lower id can rename an existing file.** The lower track id keeps the plain name, so adding such a track plans a Move. Accepted.
- **The budget counts only the tool's own files and uses estimates.** The card is not meant to hold files put there by hand, so the track limit ignores them, and free space is not rechecked during writes. Accepted.

## Testing Decisions

- **Good tests here exercise external behaviour.** Given a server state and a card state, the test checks what ends up on the card (files, bytes, M3U contents, manifest) and what the report says. They never assert on internal plan structures or call order beyond what is observable.
- **Seam 1 (primary): the sync engine.** `sync(fake ServerApi, temp dir as Card, options)`. Scenarios:
  - first sync onto a blank Card
  - re-sync with no changes writes zero bytes
  - tag change → replace
  - path-only change → move
  - removal from selection → delete and empty-folder cleanup
  - user's own files untouched
  - foreign-Server Card refused, and adopted with the override
  - over the track limit or over free space → refusal with no writes
  - interrupted mid-sync (the fake fails after N downloads) → next run resumes and finishes with a clean manifest
  - stale `.part` files cleaned up
  - hand-deleted file restored
  - playlist written in order, rewritten on reorder, deleted on removal, omitting failed tracks
  - overlapping selection entries store a track once
  - transient errors retried, permanent ones reported with a non-zero exit

  The fake `ServerApi` is an in-memory map of tracks → bytes + version. Free space comes from a small trait on the Card boundary, so tests can simulate a full card.
- **Seam 2: server-side pure logic.** Unit tests on the card path builder (sanitising, length caps, case-insensitive collision resolution, stability across calls, non-ASCII titles) and on the extended metadata fingerprint and encoder args (album artist present; fingerprint changes when it changes). Prior art: the existing tests in the transcoding cache (`fingerprint_*`, `cache_key_*`), the encoder (`args_carry_tags_as_metadata_pairs`) and the stream handlers' `content_disposition_filename` and `etag_for` tests.
- The Card Listing endpoint's repository queries are not tested at the HTTP level. The repo has no HTTP test harness yet (see `docs/transcode-follow-ups.md`). A manual smoke test against a dev Server covers the endpoint, along with one real sync onto an actual Echo Nano.
- Run through `mise run test` / `mise run check`, like the rest of the workspace.

## Out of Scope

- A web UI for building the Card Selection or starting a sync. v1 curates through existing album collections and playlists in the web UI and runs from the terminal.
- Syncing from the Android app over USB-OTG, and any browser-based (File System Access API) sync.
- Reading anything back from the Nano: play counts, favourites made on the device, or a play history to scrobble. The Nano exposes none of this in a documented form.
- Automatic selection to fit the limits ("fill the card with my most-played albums"). The tool refuses and explains; it does not choose for me.
- Other player models (Echo Mini, Rockbox, iPod), beyond keeping the Player model abstraction so they can be added.
- Bit-depth or sample-rate down-conversion profiles (for example FLAC 16/44.1). v1 offers `MP3 320` (default) and `Original` only. `Opus 128` is not offered, because the Nano's supported formats list OGG but not Opus.
- Gapless playback. The Nano does not support it, whatever the encoding.
- Flashing or managing Nano firmware.
- Running the sync on a schedule or when the card is inserted (a udev rule could call the CLI later).

## Further Notes

### Research findings (as of 2026-12-30)

- **The Echo Nano reads M3U playlists from firmware V2.0.0 (2026-10-30) onward.** The latest firmware is V3.1.0 (2026-12-19). FiiO's changelog says only "Added M3U playlist functionality." It documents no placement, extension, path style, encoding or entry limit. Reviews written before V2.0.0 say there is no M3U support, and the sibling Echo Mini still ignores M3U files (the `echo-list` project works around that with tag tricks). Before the Player model's playlist defaults are fixed, the first implementation ticket should include a **device probe**: write a handful of test playlists to a real card (root vs `Playlists/`; `.m3u` vs `.m3u8`; root-relative vs playlist-relative vs `../` paths; `/` vs `\`; ASCII vs non-ASCII names; with and without BOM; a 1,000-entry list) and record which ones the Nano lists and plays. That probe needs the device in hand, so it is the one ready-for-human step, and the engine must not wait on it: the playlist style is configuration.
- **Library limits:** a reported maximum of 8,192 tracks ("file limit"), microSD up to 256 GB, and no internal storage beyond the firmware partition. At 320 kbps, 256 GB is roughly 1,800 hours (about 25k tracks), so the **track limit, not capacity, is the binding constraint** for this library, which is larger than 8,192 tracks. Whether M3U files count toward the 8,192 is unknown. The probe should check that too, and until then the limit is a model setting.
- **Formats:** DSD64–256, WAV and FLAC to 24/192, APE to 24/96, MP3, OGG, M4A and WMA. MP3 320 is safe on every count.
- **Browsing:** the Nano has both a tag-driven media library (Artist, Genre, Album) and folder view. The firmware sorts albums by "CD number → track number → file name" and lists subfolders before files, by name. This is why album artist, disc and track tags matter, and why file names start with zero-padded `Disc-Track`.
- **Filesystem:** NTFS is not supported. FAT32 and exFAT are assumed; the documentation does not say which the Nano prefers. A 256 GB card usually comes as exFAT.
- **Cover art:** the Nano's 0.91" OLED almost certainly shows no art, so embedded art costs a little space for nothing on this device. Art stays embedded anyway, so the files are portable; a model flag to strip it can come later if space is ever tight.

### Risks

- **Server load on the first sync.** Thousands of on-demand ffmpeg encodes. The transcode cache and its eviction were sized for interactive use; a full Card sync may churn the cache. Default concurrency stays low (2), and the follow-ups doc's note that `download_track` ignores conditional requests does not matter here, because the tool decides from content versions.
- **The tag fix invalidates the transcode cache** for every encoded track, once. That is acceptable, and the cache already handles it.

### Sources

- FiiO forum, Echo Nano firmware thread: https://forum.fiio.com/note/showNoteContent.do?id=202605161533005115232
- FIIO Japan V2.0.0 announcement: https://x.com/FIIO_Japan/status/2121136723401019708
- HiFi Oasis Echo Nano review (predates V2.0.0): https://www.hifioasis.com/reviews/snowsky-echo-nano-in-depth-review-i-missed-this-kind-of-music-player/
- Hi-Fi Hub, M3U arrives on Echo / Mini / Nano: https://www.hifihub.com.br/en/firmware-driver-and-app-updates/snowsky-echo-echo-mini-and-echo-nano-get-m3u-playlists
- echo-list (Echo Mini playlist workaround): https://github.com/purpleturtle21/echo-list
