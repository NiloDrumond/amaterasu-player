# Transcode Subsystem — Follow-ups

Triaged during the whole-branch review of the transcode subsystem
(`be810e0..dbe1830`). Everything listed here was found, judged, and
deliberately not fixed. Nothing here blocks merge.

## Verify before relying on it

- **No endpoint has ever been exercised over HTTP.** Every test is a unit
  test over pure functions; nothing runs `stream_track` or `download_track`
  as an axum handler, and no authenticated request was ever possible because
  the dev database's admin predates the credentials in `apps/server/.env`.
  Route registration, extractor ordering, the 400 on an unknown profile,
  `Content-Disposition`, `Content-Type` on an encoded response, and the 304
  path therefore have no end-to-end verification.

  A ten-minute smoke test closes it, once a working admin password exists:

  ```
  GET /api/transcode/profiles
  GET /api/tracks/{id}/stream                    # ETag must match a pre-branch server
  GET /api/tracks/{id}/stream?profile=mp3-320
  GET /api/tracks/{id}/stream?profile=bogus      # expect 400, JSON envelope
  GET /api/tracks/{id}/download?profile=mp3-320  # expect Content-Disposition
  ```

  Note the pre-existing fallback bug below: a 401 cannot distinguish a
  registered route from a typo, so check bodies and headers, not status alone.

## Pre-existing bug, unrelated to this work

- **Every unmatched path returns 401 instead of 404.** `apps/server/src/routes/mod.rs`:
  axum 0.8's `Fallback::merge` takes the *second* router's fallback when merging
  two default-fallback routers, and `grafana_proxy_routes` — merged last — is
  layered with `session_extractor` + `auth_guard` + `admin_guard`. The app-wide
  404 handler is therefore auth-wrapped. Harmless to function, misleading to
  debug, and it makes "route not found" indistinguishable from "not logged in".

## Code follow-ups

- **Extract the shared request-serving path** between `stream_track` and
  `download_track` (~30 lines of open/metadata/etag plus range dispatch; the
  range math and response builders are already shared). Deferred because it
  touches the passthrough path, whose byte-identical behaviour is this
  branch's central invariant. Best done alongside the next item.
- **`download_track` ignores conditional requests.** It computes and sends
  `ETag` and `Last-Modified` but never calls `is_not_modified`, so a client
  re-syncing a library re-downloads every byte. Apply the same
  passthrough-only conditional-time rule `stream_track` uses.
- **`find_tag_context` runs twice per encoded download** — once inside
  `resolve_source`, once for the filename. Two round-trips per track across an
  album download. Fix by having `resolve_source` return the context.
- **Missing source file yields 500 on an encoded request, 404 on passthrough.**
  Map the service's "source file not found" to `AppError::NotFound`.
- **`try_exists(...).unwrap_or(false)`** (`transcoding/service.rs`) turns an IO
  error into "not found", so a permissions problem reports as a missing file.
- **`touch()` discards both error paths** (`transcoding/service.rs`). On a
  read-only or foreign-owned cache directory mtime never updates and the LRU
  silently degrades to eviction-by-creation-time, with no signal. One
  `tracing::debug!` makes it diagnosable.
- **`.part` bytes are excluded from the cache size accounting**, not just from
  eviction. Excluding them from eviction is correct; excluding them from the
  total means aggressive skipping can push `/data` past
  `TRANSCODE_CACHE_MAX_GB` until the next stale sweep (up to 6h).
- **`collect_entries` and `sweep_stale_parts` duplicate the shard walk**,
  differing only in extension-filter polarity.
- **`tokio::join!` of two infinite loops on one task** (`tasks/mod.rs`) means a
  panic in the session-expiry loop also kills cache eviction. Two
  `tokio::spawn`s isolate them.
- **The inflight map leaks an entry when a request is cancelled mid-encode** —
  `release()` is not in a `Drop` guard. Self-heals on the next request for that
  key; ~100 bytes each.
- **Config parse failures are silent.** `TRANSCODE_CONCURRENCY=four` quietly
  yields the default; a warning would help.
- **`Opus_128.mime()` is `audio/ogg`** while the passthrough path returns
  `audio/ogg; codecs=opus` for a `.opus` source.
- **No RFC 6266 `filename*=UTF-8''` fallback** on downloads, so non-ASCII
  titles may mangle in strict clients. No injection risk — quotes and control
  characters are stripped.
- **A malformed query string** (`?%zz`, or a duplicated `profile` key) is
  rejected by axum with plain text, escaping the app's JSON error envelope.

## Test gaps

- **No test distinguishes a per-key lock from a global one.**
  `concurrent_requests_for_one_key_encode_exactly_once` would pass identically
  with a single global mutex; nothing asserts two *different* keys encode
  concurrently, or that the semaphore bounds anything. A serialization
  regression would go undetected.
- **The ffmpeg integration test asserts only output size and the `ID3` magic**,
  where the spec asked for codec and duration. Both profiles were verified by
  hand against real ffmpeg (FLAC and M4A, with and without cover art), so the
  risk is known-low — but the assertions should be tightened so a future
  profile edit is caught.
- **`inflight_map_does_not_grow_without_bound` is sequential** and covers
  neither the cancellation path nor the documented contended case where two
  releasers both skip removal. Note `inflight_len() == 0` is not an invariant
  under contention; a contended version must assert a bound, not zero.
