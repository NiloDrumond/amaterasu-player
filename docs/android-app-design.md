# Android App Design

## Context

Amaterasu is a self-hosted music server: a Rust/axum backend and a SvelteKit
frontend, both behind nginx in a single container. The frontend is reachable
from a phone browser today, but there is no installable app, the UI is
desktop-only, and nothing works without a live connection to the server.

The goal is an installable Android app with a mobile-responsive UI, offline
playback of downloaded tracks, server-side transcoding so a phone is not asked
to store FLAC, and automated APK builds alongside the existing Docker image
builds.

### The constraint that shapes everything

The frontend is SSR-first. Every route has a `+page.server.ts` (21 of them), the auth gate
lives in `apps/web/src/routes/(protected)/+layout.server.ts`, and
`apps/web/src/hooks.server.ts` exists solely to hand-forward the session cookie
from the Bun process to the Rust API. None of that can run without the server.
A WebView pointed at an unreachable server gets no shell, no cached pages, not
even a login screen.

Offline is therefore not a feature bolted onto the current architecture. It
requires the data-loading layer to move client-side first. That conversion is
step P1 of this plan and blocks most of the rest.

### Decisions taken

- **SPA everywhere**, not a dual SSR/SPA build. One code path for browser and
  app; the SSR benefits (SEO, first paint) are worth nothing behind a login on
  a private server.
- **PWA groundwork plus a Capacitor APK.** The service worker and manifest work
  is done once and serves both the browser's "Install app" and the packaged
  app, which wraps the same static bundle.
- **Downloads-only offline.** Offline surfaces what was explicitly downloaded.
  No full library mirror, no sync engine.
- **A transcode profile table with two entries** (`Mp3_320` default,
  `Opus_128` space-saver), applied to both downloads and streaming.
- **Builds on GitHub Actions**, attached to GitHub Releases on the existing
  push mirror, using the same `v*.*.*` tag trigger as `docker-publish.yml`.

### Out of scope

Full library metadata mirror; offline playlist editing; iOS; Android Auto;
Play Store distribution; Codeberg-side release attachments. Each is a later
decision, not a deferred obligation.

## Sub-projects

Nine pieces, each with its own spec and implementation cycle. This document
defines their shape and the seams between them.

| | Sub-project | Depends on |
|---|---|---|
| P0 | Background-audio spike | — |
| P1 | SPA conversion | — |
| P2 | Mobile responsive UI | — |
| P3 | Transcode subsystem (server) | — |
| P4 | PWA shell | P1 |
| P5 | Offline store and downloads (done) | P1, P3, P4 |
| P6a | Cross-origin auth | P1 |
| P6b | Capacitor shell | P0, P1–P5, P6a |
| P6c | Release CI | P6b |

**Order: P0 → P3 and P2 in parallel → P1 → P4 → P5 → P6a → P6b → P6c.**

P0 comes first because it can invalidate the packaging decision. P3 and P2 are
independent of the SPA conversion and deliver value to the existing web app
immediately. P1 lands alone, with no feature work mixed in, because its risk is
regression across every route at once.

## P0 — Background-audio spike

**Question:** can a WebView-hosted `<audio>` element deliver acceptable
background playback on Android — surviving backgrounding, showing lockscreen
and notification controls, and handling audio focus against other apps?

This is the single assumption that could invalidate the Capacitor choice. A
WebView's media element is subject to being throttled or suspended when the app
backgrounds, and Capacitor does not address this out of the box; it needs a
foreground service and a media-session notification. For a music player this is
not a nice-to-have.

**Probe:** a throwaway Capacitor shell around the *current* deployed app,
pointed at a live instance. Validate: playback continues with the screen off
and the app backgrounded; lockscreen and notification transport controls appear
and work; audio focus is ceded and regained correctly around a phone call or
another media app; playback survives several minutes of idle.

**Output:** a recommendation, not code. Everything built here is throwaway. If
background playback cannot be made solid, the packaging decision reopens and
the native-Kotlin option — rejected on cost during design — is back on the
table, having been reconsidered before P1–P5 were invested in rather than
after.

### Outcome — RESOLVED, Capacitor confirmed viable

Run in three rounds: Chromium on Android over the LAN, then a throwaway
Capacitor shell, then the same shell with a media-session plugin.

**Background playback needs a foreground service, and that is enough.** In a
plain browser, audio died after 2–3 minutes backgrounded under Android's
default battery optimisation, and survived only when the browser was manually
set to Unrestricted. In the Capacitor shell with a foreground service
(`mediaPlayback` type) holding the process, playback ran 15+ minutes
backgrounded with the screen off, auto-advancing between tracks, on **default**
battery settings. Audio focus, the becoming-noisy pause, and queue
auto-advance all behaved correctly.

**This kills the PWA-only fallback.** Battery policy belongs to the browser, and
no product can ask users to set their whole browser to Unrestricted. A packaged
app gets its own policy and, more importantly, the foreground service Android
actually sanctions for this. The original packaging decision is reinforced, not
invalidated.

**Android System WebView does NOT surface `navigator.mediaSession` to the OS.**
Chrome does; the WebView does not. The web Media Session API alone produces no
lockscreen or notification controls inside a packaged app. This needs a plugin,
and the plugin landscape matters:

| Plugin | Verdict |
|---|---|
| `@jofr/capacitor-media-session` | Abandoned (last publish Aug 2024), and GPL-3.0 |
| `capacitor-media-session` | Abandoned 2022 |
| `@capawesome-team/capacitor-media-session` | Maintained, but paid (Insiders) |
| **`@capgo/capacitor-media-session`** | **Chosen: MPL-2.0, actively maintained, tracks Capacitor majors** |

With that plugin, metadata, artwork, lockscreen and notification transport
controls and the position scrubber all work. It also fixed a defect seen in the
browser round: the native session persists across track changes, where the web
API's notification was torn down and rebuilt every time the `<audio>` `src`
swapped.

### Findings P5/P6 depend on

- **`setActionHandler` takes two arguments**, `(options, handler)`. A function
  cannot cross the Capacitor bridge inside a serialized options object — fold
  the handler in and it is silently dropped, producing a notification with
  correct metadata and no buttons at all. This cost a debugging round.
- **`apps/web` needs no native dependency.** The player module feature-detects
  `window.Capacitor.Plugins.MediaSession` and falls back to
  `navigator.mediaSession`, so the browser build is untouched. P6b may still
  prefer the npm package for its types once the SPA is bundled.
- **`navigator.mediaSession` requires a secure context.** Over plain HTTP on a
  LAN address it does not exist, so browser-based testing needs Chrome's
  "Insecure origins treated as secure" flag or the result is a false negative.
- **Capacitor 8 requires Node >= 22.**
- Android template targets `compileSdk`/`targetSdk` 36, `minSdk` 24.
- A dev shell pointed at a LAN address needs `server.cleartext: true`, or the
  WebView fails silently with a blank screen.
- The foreground service needs `FOREGROUND_SERVICE`,
  `FOREGROUND_SERVICE_MEDIA_PLAYBACK` and `POST_NOTIFICATIONS`. Without the
  notification grant the service has no visible notification, which is exactly
  what Android kills.

**Still unverified:** iOS (out of scope), and whether the plugin's own service
makes a separate keep-alive service redundant — the spike ran both deliberately,
to keep background playback constant while testing media controls. P6b should
try the plugin alone first.

## P1 — SPA conversion

Convert the frontend from SSR to a static single-page app.

- Twenty of the 21 `+page.server.ts` files become `+page.ts`. Pagination and
  sort already travel through `url.searchParams`
  (`apps/web/src/lib/utils/pagination.ts`), which behaves identically in a
  universal load. The 21st, `(auth)/login/+page.server.ts`, is a form action
  rather than a load: form actions need a server, so it becomes a client-side
  submit instead of a rename.
- `ssr = false` and `prerender = false` at the root layout; `adapter-static`
  with `fallback: 'index.html'` replaces `svelte-adapter-bun`.
- The three `+layout.server.ts` files — `(auth)`, `(protected)` and
  `(protected)/admin` — collapse into client-side guards (`+layout.ts` files with their bodies unchanged); the
  protected one returns the current user as layout data rather than holding it
  in a session store. It must tolerate an unreachable server
  once P5 lands (see *Offline auth*).
- `apps/web/src/hooks.server.ts` is deleted outright. Its cookie-forwarding and
  `X-Forwarded-*` propagation exist only to serve SSR fetches; with no server
  render, the browser talks to the API directly and carries its own cookie.
  SSR error forwarding to `/api/client-logs` is already duplicated by the
  client-side logger.
- The API base URL becomes configurable rather than implicitly same-origin, so
  the packaged app can point at an arbitrary server. It is a **runtime** value,
  not a build-time environment variable: the web deployment is always
  same-origin, and the packaged app's value is whatever address the user
  enters, which is unknown at build time.
- The server keeps emitting origin-relative media URLs — it is reachable at
  more than one address, so it cannot know its own. The client resolves them
  through `mediaUrl()` at 16 sites: 14 `<img src>` bindings, the Media Session
  artwork, and the player's `streamUrl`.
- `Dockerfile` drops the `bun` binary copy into the runtime image (the `oven/bun` builder
  stage necessarily remains); nginx
  serves the static bundle from `/app/web` with SPA fallback, and
  `infra/docker/entrypoint.sh` no longer starts a Bun process.

**Consequence worth stating plainly:** the production container goes from three
processes to two, and the most fragile piece of the current deployment — the
cookie-forwarding workaround — stops existing.

**Risk:** regression across 21 routes and three layout guards simultaneously.
Mitigation: P1 ships alone, and every route is walked against a per-route
checklist before merge. This is not unit-testable in any meaningful way; the
checklist is the test.

Specified in `docs/spa-conversion-design.md`, planned in
`docs/spa-conversion-plan.md`, verified against
`docs/spa-conversion-checklist.md`.

## P2 — Mobile responsive UI

The app is desktop-only: 35 responsive utilities exist across the entire
frontend. This is mostly greenfield.

- Sidebar collapses to an off-canvas sheet below `md`. The shadcn-svelte
  `Sidebar` primitive in use at
  `apps/web/src/routes/(protected)/+layout.svelte` already supports a mobile
  sheet mode.
- The player bar becomes a compact mini-bar that expands to a full-screen
  now-playing view on tap, reusing the existing
  `apps/web/src/lib/components/player/player-focused.svelte`.
- Track tables built on `@tanstack/table-core` need a list-row variant at
  narrow widths; a dense column grid is unusable on a phone.
- Touch target sizing, safe-area insets, and `viewport-fit=cover` in
  `apps/web/src/app.html`.

Density stays compact and desktop-first in spirit — no hero sections, no
mobile-only greeting screens, no CTAs duplicating navigation.

## P3 — Transcode subsystem

Server-side only. Independent of all frontend work and mergeable first.

### Profiles

A `TranscodeProfile` enum — `Original`, `Mp3_320`, `Opus_128` — backed by a
params table of codec, bitrate, container, extension, MIME type and ffmpeg
arguments. `GET /api/transcode/profiles` exposes the table so client settings
are not hardcoded. Adding a profile is one row.

### Cache

Content-addressed on disk:

```
$DATA_DIR/transcodes/{hash[0:2]}/{hash}.{profile}.{ext}
```

keyed on `track.audio_hash`, which is already stored and already used to derive
ETags in `apps/server/src/handlers/stream_handlers.rs`. Invalidation is
therefore free: re-tagging or replacing a source file changes the hash, and the
stale entry ages out of the cache rather than being served.

Disk entries are immutable once written, but the *URL* is not:
`/stream?profile=mp3-320` is a stable URL whose content legitimately changes
when a track's metadata is edited, so the response correctly keeps
`Cache-Control: private, no-cache` rather than `immutable` — marking it
immutable would pin stale tags in client caches indefinitely. The existing
Range/ETag/If-None-Match code path in `stream_handlers.rs` is reused verbatim
once the file exists, with the ETag derived from the cache key (which folds in
a metadata fingerprint) so a tag edit still revalidates correctly instead of
serving a false 304. Materialize, then serve exactly as today. This is what
makes seeking work on a transcoded stream, and what makes transcoded streaming
affordable at all.

### Single-flight and concurrency

An album download issues one request per track. A per-key wait map ensures one
ffmpeg process per cache key, with later callers awaiting the first rather than
racing it; without this, one "download album" tap spawns a dozen encoders.

A semaphore caps total concurrent transcodes, defaulting to roughly half of
available parallelism and configurable via `TRANSCODE_CONCURRENCY`. The
existing CI publishes arm64 images, so low-power hardware is a real target and
unbounded ffmpeg would make it unusable.

### Eviction

Size-capped LRU sweep, `TRANSCODE_CACHE_MAX_GB` defaulting to 10, run by a
background task following the pattern in `apps/server/src/tasks/auth_tasks.rs`.

### ffmpeg: spawn the binary

`ffmpeg-next` is already a dependency but is used for metadata probing during
scanning. Driving a full encode through the libav bindings means encoder setup,
resampling and frame pumping — a large amount of fiddly code — whereas
`Command::new("ffmpeg")` is a handful of lines, trivially debuggable, and makes
a new profile a string change.

The cost is explicit and was weighed against a stated budget of no more than a
200MB increase in server footprint:

- **Disk/image:** the runtime image installs the libav* *libraries* but not the
  `ffmpeg` *binary*, so this adds roughly 60–70MB. Paid once, costs nothing at
  rest.
- **RAM:** zero at idle; roughly 30–80MB per *running* transcode. This is the
  reason `TRANSCODE_CONCURRENCY` exists and why it defaults to about half of
  available parallelism — on a 4-core host that bounds peak transcode memory
  near 160MB during an album download, and the cap is the knob to turn down on
  constrained hardware.

A secondary benefit is that the `ffmpeg` package guarantees a working
libmp3lame encoder, which Debian's bare libavcodec does not.

### Endpoints

- `GET /api/tracks/{id}/stream?profile=` — `Original` is the default, so
  current behaviour is byte-for-byte unchanged and risk to the working playback
  path is confined to a new branch.
- `GET /api/tracks/{id}/download?profile=` — same cache, `Content-Disposition:
  attachment`, with tags and cover art embedded so downloaded files are
  self-describing.

### Testing

Unit tests for profile params, cache-key derivation, LRU ordering, and
single-flight behaviour (N concurrent callers produce exactly one process). An
integration test transcodes a small fixture and asserts output codec and
duration. Existing Range tests are reused unchanged.

## Auth and origin

In a Capacitor WebView the app is served from `https://localhost` while the
server is at the user's own domain, so every API call is cross-site. The
session cookie is `SameSite=Lax`
(`apps/server/src/handlers/auth_handlers.rs`), so it will simply not be sent.
Relaxing it to `SameSite=None` is not a fix either — that is a third-party
cookie, which Chromium's WebView increasingly blocks.

The binding constraint is the media element: `<audio src="https://…/stream">`
issues its own request and **cannot carry headers**. Any header-only scheme
solves the API and not playback.

### Approach: sessions double as bearer tokens

1. `Authorization: Bearer <session_id>` accepted as a fallback when no cookie
   is present. `extract_session` in `apps/server/src/auth/middleware.rs` reads
   only the cookie jar today; the fallback is a small change that reuses all
   existing session machinery untouched — expiry, `MAX_USER_SESSIONS`, and the
   cleanup task. The session id is already a capability token; this stops
   requiring that it arrive in a cookie.
2. Short-lived signed URLs for media. `/stream`, `/download` and `/covers`
   additionally accept `?token=`, an HMAC over `(session_id, exp)` with a
   server secret, minted by `POST /api/auth/media-token`. It is scoped to
   the session rather than to one resource, so one token serves every track,
   cover and lockscreen artwork. Scrubbed from access logs. The signed form
   avoids parking the long-lived session id in URLs and log files.
3. CORS always allows `https://localhost`, without credentials, in addition
   to the existing `CORS_ALLOWED_ORIGINS` config (`apps/server/src/config.rs`).
4. Cookies are unchanged for browser clients, which remain same-origin. No
   regression path to the existing web login.

A side benefit is that the API becomes usable by third-party clients.

Built in P6a. Recorded in `docs/adr/0002-app-auth-bearer-sessions-and-media-tokens.md`.

**Rejected:** routing requests through Capacitor's native HTTP bridge. It
handles cookies natively and bypasses CORS, but it buffers whole responses
rather than streaming, so Range requests and `<audio>` playback break. It
solves the easy half of the problem.

## P4 — PWA shell

- `apps/web/src/service-worker.ts` using SvelteKit's native support:
  precache the app shell and build assets, navigation fallback to the SPA
  entry.
- `manifest.webmanifest`, icon set, theme colour, `display: standalone`.
- An offline store driven by `navigator.onLine` and, in the app,
  `@capacitor/network`.
- Offline route guard: library routes render an offline empty state pointing at
  Downloads rather than erroring.
- `navigator.storage.persist()` requested on first download, so the browser
  does not evict audio under storage pressure.
- Media Session API for lockscreen and notification metadata and transport
  controls.

Media Session landed early, with the P0 spike: `apps/web/src/lib/player/media-session.svelte.ts`
already covers metadata, artwork, position state and transport handlers, with
the Capacitor bridge and the `navigator.mediaSession` fallback.

Planned in `docs/pwa-shell-plan.md`, verified against
`docs/pwa-shell-checklist.md`.

## P5 — Offline store and downloads

### Two stores, split by data shape

**Metadata in IndexedDB**, deliberately denormalized — offline there is no
library to join against, so the snapshot *is* the offline library:

- `downloads`, keyed by track id: status, profile, byte size, blob key, and a
  full `TrackResponse` snapshot
- `download_groups`, keyed by `album:{uuid}` or `playlist:{uuid}`: display
  name, member track ids, cover key — so the Downloads view can present "Album
  (12 tracks)" and removal works per group
- `covers`: blobs, small enough to live in IndexedDB directly
- `outbox`: mutations queued while offline

**Audio bytes behind a `BlobStore` interface** with two implementations chosen
at runtime by a capability check:

```ts
interface BlobStore {
  put(key: string, body: ReadableStream, onProgress: (n: number) => void): Promise<void>;
  getUrl(key: string): Promise<string>;
  delete(key: string): Promise<void>;
  has(key: string): Promise<boolean>;
  usage(): Promise<number>;
}
```

- `OpfsBlobStore` for the browser PWA — Origin Private File System, streaming
  writes, no quota cliff once persistent storage is granted.
- `CapacitorBlobStore` for the app — `@capacitor/filesystem` under
  `Directory.Data`, with `Capacitor.convertFileSrc()` producing a URL that
  `<audio>` plays with Range support, so seeking within a downloaded track
  works.

Everything above this interface is shared. This seam is what makes the PWA and
the APK one codebase rather than two.

### Download queue

`downloads.svelte.ts`: concurrency of 2, per-track progress and retry with
backoff. Download controls appear on album, playlist and track rows; a
Downloads view lists groups with storage accounting and a clear-all action.

Two things first planned here were cut on 2026-11-05: pause and resume, and
resume of interrupted transfers via Range. Partial OPFS writes are discarded on
failure, so byte-level resume would need a second write path, and a lost
transfer costs only one track: a group can be resumed, and resuming skips what
is already on the device. The "download over Wi-Fi only" preference and the
transcode profile for downloads moved to P6b.

Specified in `.scratch/downloads-view/spec.md`.

### The player seam

`streamUrl` in `apps/web/src/lib/player/player.svelte.ts` currently derives
from the track id alone. It becomes a resolver: consult the download store
first and return a local URL; otherwise return the remote stream URL carrying
the active profile and media token. Queue, shuffle, repeat, scrobbling and the
visualizer are untouched.

### Trap: MediaElementSource and CORS

`attachAudio()` in `player.svelte.ts` routes the element through a
`MediaElementSource` into an `AnalyserNode` for the visualizer. A
`MediaElementSource` constructed from a **cross-origin** media element without
CORS approval does not raise an error — it silently outputs *silence*. In the
packaged app, where the audio origin differs from the app origin, this kills
playback audio entirely, not merely the visualizer.

The stream endpoint must therefore send `Access-Control-Allow-Origin` and the
element must carry `crossorigin="anonymous"`.

### Offline auth

The auth guard redirects to `/login` when the current-user call fails. Offline
that call always fails, so a cold offline launch would bounce to a login screen
that cannot work. The guard must short-circuit on a cached user profile plus an
offline signal. Small change; total blocker if missed.

### Outbox

Scrobbles and favourite toggles queue offline and replay on reconnect.
Scrobbles need a server amendment: `POST /api/tracks/{id}/scrobble` must accept
a client-supplied `playedAt`, validated as neither in the future nor absurdly
old. Without it, a flight's worth of listening lands at a single
reconnection-time instant.

A replay can repeat a play whose response was lost, so scrobbles also carry a
client-generated id. See `docs/adr/0001-client-ids-for-replayed-scrobbles.md`.

Playlist mutations are rejected offline. Ordering conflicts are not worth
solving yet.

Specified in `.scratch/outbox/spec.md`.

### Testing

The store and queue logic is pure enough to test headlessly under vitest
against a fake `BlobStore`: queue state transitions, group resume, eviction of
removed groups, outbox replay ordering and idempotency.

**Done 2026-12-04.** Planned in `docs/offline-playback-plan.md`, then
specified in `.scratch/downloads-view/spec.md` and `.scratch/outbox/spec.md`.
Verified against `docs/offline-playback-checklist.md`,
`docs/downloads-view-checklist.md` and `docs/outbox-checklist.md`. One Outbox
defect is open for a decision: a 502 from a proxy in front of a dead server is
not queued (defect 1 in `docs/outbox-checklist.md`).

## P6 — Capacitor packaging and release CI

Split three ways, because each part carries its own risk and P6a can be
proven without a phone. Each part gets its own spec and checklist.

## P6a — Cross-origin auth

Builds *Auth and origin* above. Lands alone, and is tested from a browser on
a second origin before any Android work.

- **Bearer sessions.** `extract_session` falls back to `Authorization: Bearer
  <session_id>` when there is no cookie. Login returns the session id in the
  body only when the request opts in with `{"client":"app"}`, so the
  browser's HttpOnly cookie keeps its protection. The app keeps the id in
  `@capacitor/preferences`.
- **Media token.** An HMAC over `(session_id, exp)`, with a TTL of 6 hours,
  minted by `POST /api/auth/media-token` and refreshed at half-life.
  Validation also requires a live session, so signing out ends it. `token` is
  scrubbed from access logs.
- **Client.** The token and bearer header are added only when the API base
  is cross-origin (non-empty), which in practice means the packaged app.
  `mediaUrl()` appends the token, so none of its call sites change. The web
  deployment's URLs, ETags and caches stay as they are.
- **Expiry mid-track.** A media 401 on the current track re-resolves its URL
  with a fresh token and resumes at the same position, once, before giving up.
- **CORS.** `https://localhost` is always allowed, without credentials.
- **Server identity.** A **Server** (see `GLOSSARY.md`) generates a random
  UUID on first start and stores it in the database. The migration creates
  the row when it is missing. An unauthenticated `GET /api/server` returns
  `{ product: "amaterasu", instanceId, version }`.

## P6b — Capacitor shell

- An `apps/mobile` Capacitor project wrapping the static bundle produced by
  `apps/web`. `applicationId` is `dev.amaterasu.player`, display name
  "Amaterasu", and the launcher icons are generated from the P4 icon set
  (adaptive: the existing mark on a flat theme-colour background). The
  application id can never change once installs exist.
- Plugins: `@capacitor/filesystem`, `@capacitor/file-transfer`,
  `@capacitor/preferences`, `@capacitor/network` and
  `@capgo/capacitor-media-session`.

### Onboarding and Server changes

- A first-launch screen captures the server address. The app boots to it
  whenever no address is set.
- Release builds accept only `https://` addresses. The app origin is
  `https://localhost`, so an `http://` server would be blocked as mixed
  content. LAN `http` is for dev builds (`server.cleartext`) only.
- Before saving, onboarding probes `GET /api/server`. "Can't reach it" and
  "reachable, but not Amaterasu" get different messages. The address is
  stored with the Server's `instanceId`.
- The app warns, without blocking, when the Server's `version` is older than
  the minimum the app needs (the release that ships P6a).
- The login screen shows the current address with a "Change server" link,
  which goes back to onboarding. A new address that answers with the same
  `instanceId` keeps everything. A different Server asks for confirmation,
  then clears the Downloads and the Outbox, because their track ids and
  Accounts mean nothing there. Signing out behaves as it does today.

### Downloads in the app

- **`fetchInto` seam.** Streaming tens of megabytes across the bridge as
  base64 `appendFile` chunks is slow and uses a lot of memory, so the fetch
  moves into the store. `BlobStore.put(key, stream)` becomes
  `fetchInto(key, url, headers, signal, onProgress)`. `OpfsBlobStore` does
  internally the `fetch` and stream it does now. `CapacitorBlobStore` uses
  `@capacitor/file-transfer` (`Filesystem.downloadFile` has been deprecated
  since 7.1) to download into `Directory.Data` under a temporary name and
  renames it when complete, keeping the contract that a failed write leaves
  nothing behind. Retry and abort stay in the queue.
- **Orphan reconciliation.** Audio files are not evictable, but the
  IndexedDB metadata is if `persisted()` is `false`. At launch,
  `CapacitorBlobStore` deletes files that no `downloads` record points to.
- **Download profile.** One global setting, `Mp3_320` by default, applied to
  new downloads only. Existing Downloads keep the profile they were fetched
  with. The streaming profile stays `Original` and is out of scope.
- **Wi-Fi only.** App-only, on by default, backed by `@capacitor/network`.
  On cellular, queued downloads wait and show "Waiting for Wi-Fi". A
  download running when Wi-Fi drops is aborted and requeued. The browser PWA
  neither shows nor enforces the preference.

### Background playback

- Try `@capgo/capacitor-media-session` alone first. If it does not survive 15
  minutes with the screen off on default battery settings, fall back to a
  small local plugin in `apps/mobile` that holds a `mediaPlayback` foreground
  service, rather than a third-party package.
- Offline lockscreen artwork: the native side cannot fetch a `blob:` URL, so
  a Download's cover is passed as a `data:` URL built from its IndexedDB
  blob. If the plugin rejects that, write the cover next to the audio and
  pass its `convertFileSrc` path.

### Checked on a device

`navigator.storage.persisted()` in the installed app (it was `false` after a
545 MB download on `localhost`), and offline lockscreen artwork.

## P6c — Release CI

`.github/workflows/android-release.yml`, on the GitHub push mirror alongside
the existing Docker workflow:

- Pull requests build an unsigned debug APK, so packaging breakage surfaces on
  the PR rather than at tag time.
- Pushes to `main` publish a rolling nightly, signed with the release key
  under the `dev.amaterasu.player.nightly` application id, so it installs
  alongside a release build and never has to upgrade across signatures.
- `v*.*.*` tags build a signed release APK and attach it to the GitHub Release
  — the same trigger as `docker-publish.yml`, so app and image versions move
  together and server/app compatibility stays legible.

Steps: checkout, Bun install and static build, Java and Android SDK setup,
`cap sync android`, Gradle assemble, sign, attach. Gradle and Bun caches are
keyed as in the existing workflow. For tags, `versionName` is the tag and
`versionCode` is `major*1_000_000 + minor*1_000 + patch`. Nightlies use the
workflow run number, which cannot collide because the application id differs.

Secrets: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
`ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.

**Keystore custody:** back the keystore up outside CI at the moment it is
created. If it is lost, existing installations can never be upgraded — only
uninstalled and reinstalled. A wizard script walks through `keytool`, the
off-CI backup and `gh secret set`, so this one-way step is scripted instead
of remembered.

No in-app updater. Users learn of new versions from the GitHub Release and
from the old-Server warning. "A newer app is available" is a later decision.

## Risk register

1. **Background audio in a WebView.** The assumption that could invalidate the
   packaging choice. Addressed by making P0 a spike that runs before anything
   is invested in P1–P5.
2. **P1 route regressions.** Twenty-one load functions and three layout guards
   change at once. Mitigated by shipping P1 alone against a per-route
   checklist.
3. **Image size.** +60–70MB for the `ffmpeg` binary, accepted deliberately in
   exchange for a far smaller and more maintainable transcode implementation.
4. **Keystore loss.** Unrecoverable for existing installs. Mitigated by
   off-CI backup at creation.
5. **Transcode latency on weak hardware.** First play of a cold album stutters.
   Mitigated by prefetching the next queued track's transcode.
6. **The `MediaElementSource` CORS trap.** Silent failure mode, documented
   above so it is designed around rather than debugged.
