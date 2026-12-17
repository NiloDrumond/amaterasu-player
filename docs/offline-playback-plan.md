# Offline Playback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Download a track or an album to the device and play it with no
network — the bytes, the metadata to render it, and a signed-in shell that
still opens when the server is unreachable.

**Architecture:** Two stores split by data shape. Metadata goes in IndexedDB,
deliberately denormalized: offline there is no library to join against, so the
snapshot *is* the offline library. Audio bytes go behind a `BlobStore`
interface with one implementation here (`OpfsBlobStore`) and room for the
Capacitor one in P6 — that seam is what keeps the PWA and the APK one codebase.
Both stores are reached through interfaces, so the queue, the resolver and the
guard are unit tested against in-memory fakes while the two browser-only
implementations are thin enough to verify by hand. `streamUrl` in the player
stops being a derivation of the track id and becomes a resolved value:
local first, remote otherwise.

**Tech Stack:** SvelteKit 2 (`adapter-static`, SPA, universal loads only),
Svelte 5 runes, TypeScript, IndexedDB, Origin Private File System, vitest
(`environment: 'node'`), bun (never npm/pnpm).

**Spec:** `docs/android-app-design.md` § P5 — Offline store and downloads

## Global Constraints

- Package manager is **bun**. Never npm or pnpm.
- `mise run check` must stay at 0 errors and 0 warnings.
- `apps/web` carries **no native dependency**. Capacitor plugins are read off
  the injected `globalThis.Capacitor.Plugins` global.
- No new runtime dependency for storage: IndexedDB and OPFS are platform APIs.
  No `idb`, no `dexie`, no `fake-indexeddb` — the repo's established pattern is
  an injected interface with an in-memory fake, as `ConnectivitySource` does.
- Offline is **downloads-only**. No library mirror, no API response cache.
- Density stays compact: no hero sections, no full-page marketing states.
- Commit after every task. Do not squash tasks into one commit.

## Review Focus

Five failure modes the spec implies that no obvious task would exercise. Each
line names the test that pins it and the task that owns it.

1. **An interrupted download must not look complete.** Bytes land in OPFS over
   many seconds; a `done` record written before the last chunk leaves a track
   that is listed as available and plays silence or a truncated file. The
   record is written *after* the blob write resolves, and a failed write
   leaves no record at all. Pinned by Task 5's `a failed blob write leaves the
   track re-downloadable` test.
2. **Resolving the URL must not restart playback.** The resolver is async while
   `streamUrl` was synchronous. If it resolves after the element has started,
   assigning a new `src` restarts the track from zero — the kind of defect that
   only shows up on a slow device. Resolution happens on track change, before
   play, and resolving to the same URL must not reassign. Pinned by Task 6's
   `resolving twice for the same track yields one assignment` test.
3. **Blob URLs leak whole files.** `URL.createObjectURL` holds the blob alive
   until revoked; a listening session that changes track 200 times pins 200
   files in memory. The previous URL is revoked on every change and on
   teardown, and only URLs this code created are revoked. Pinned by Task 6's
   `the previous object URL is revoked when the track changes` test.
4. **A cached profile must never outlive the server's answer.** The offline
   short-circuit renders the shell from a cached user. Online, the server's
   answer always wins, and a 401 must clear the cache — otherwise a signed-out
   user keeps a shell that looks signed in. Pinned by Task 8's
   `a 401 clears the cached profile` test.
5. **`MediaElementSource` on a cross-origin element outputs silence, not an
   error.** `attachAudio()` routes the element through the analyser; the
   failure is silent audio, not a thrown exception, and it kills playback
   rather than just the visualizer. Same-origin and `blob:` URLs are safe,
   which is every URL this plan produces — the attribute goes on now so P6's
   cross-origin case starts from the right place. Pinned by Task 7's checklist
   row (playback *and* visualizer after the attribute lands).

## What this plan is not

- **No Downloads view.** No group list, no storage accounting, no clear-all.
  The next plan owns it. This one ships a download action and progress where
  the tracks already are.
- **No queue polish.** No pause/resume, no retry with backoff, no resume of an
  interrupted transfer via Range, no "Wi-Fi only" preference. A failed download
  is marked failed and can be started again.
- **No outbox replay and no server change.** Scrobbles and favourites still
  require the network. `track_plays.played_at` already exists with
  `DEFAULT now()`, so the amendment the spec asks for needs no migration — it
  is a field on `ScrobbleParams` plus validation, and it belongs with the
  outbox that uses it.
  *Since done:* the Outbox (`.scratch/outbox/spec.md`) now queues and replays
  plays and favourite changes. It did need a migration after all, for the
  `client_play_id` that makes a replayed play count once
  (`docs/adr/0001-client-ids-for-replayed-scrobbles.md`). Verified in
  `docs/outbox-checklist.md`.
- **No `CapacitorBlobStore`.** Nothing here can exercise it: there is no device
  and no packaged app until P6. The interface is designed for it, which is the
  part that has to be right now.
- **No transcode profile selection.** Downloads request `original`. The record
  carries a `profile` field so a later plan can vary it, and the remote URL is
  unchanged from today's.
- **No playlist download control.** The spec asks for one on album, playlist
  and track rows; the group record already keys on `playlist:{uuid}`, so the
  control lands with the Downloads view that manages groups.

## File Structure

| File | Responsibility |
|---|---|
| `src/lib/offline/records.ts` | The stored shapes: `DownloadRecord`, `DownloadGroupRecord`, `CoverRecord`, `DownloadStatus`. No behaviour. |
| `src/lib/offline/offline-store.ts` | The `OfflineStore` interface — the metadata seam every consumer takes. |
| `src/lib/offline/memory-offline-store.ts` | In-memory `OfflineStore`. A test double, and the only one the unit tests see. |
| `src/lib/offline/idb-offline-store.ts` | `OfflineStore` over IndexedDB. Schema v1, four object stores. Browser-only; verified by checklist. |
| `src/lib/offline/blob-store.ts` | The `BlobStore` interface plus `MemoryBlobStore`. |
| `src/lib/offline/opfs-blob-store.ts` | `BlobStore` over the Origin Private File System, streaming writes. Browser-only. |
| `src/lib/offline/offline-storage.ts` | Chooses the real implementations at runtime, once, behind `getOfflineStorage()`. |
| `src/lib/state/downloads.svelte.ts` | The download queue: concurrency 2, per-track progress, group records, cover fetch. |
| `src/lib/offline/resolve-stream-url.ts` | Pure: given a track and the two stores, the URL to play. |
| `src/lib/player/player.svelte.ts` | `streamUrl` becomes resolved state; object-URL lifecycle. |
| `src/lib/components/player/player-bar.svelte` | `crossorigin` on the `<audio>` element. |
| `src/lib/services/offline-identity.ts` | The cached user profile: read, write, clear. |
| `src/lib/services/auth-guard.ts` | Gains `resolveSession()`, which folds the cached profile into the outcome. |
| `src/routes/(protected)/+layout.ts` | Uses it: offline with a cached user renders the shell instead of erroring. |
| `src/lib/components/offline/download-button.svelte` | The one download affordance, used by album and track rows. |
| `docs/offline-playback-checklist.md` | The acceptance test, walked in a browser against the built image. |

---

### Task 1: Stored record shapes and the metadata seam

**Files:**

- Create: `apps/web/src/lib/offline/records.ts`
- Create: `apps/web/src/lib/offline/offline-store.ts`
- Create: `apps/web/src/lib/offline/memory-offline-store.ts`
- Test: `apps/web/src/lib/offline/memory-offline-store.test.ts`

**Interfaces:**

- Consumes: `TrackResponse` from `$lib/bindings/response/track/track-response`,
  `TranscodeProfile` from `$lib/bindings/response/transcode/transcode-profile`.
- Produces:
  ```ts
  type DownloadStatus = 'queued' | 'downloading' | 'done' | 'error';

  type DownloadRecord = {
      trackId: string;
      status: DownloadStatus;
      profile: TranscodeProfile;
      bytes: number;
      blobKey: string | null;   // null until the bytes land, and on failure
      groupId: string | null;
      track: TrackResponse;   // the denormalized snapshot
      error?: string;
  };

  type DownloadGroupRecord = {
      id: string;             // `album:{uuid}` or `playlist:{uuid}`
      name: string;
      trackIds: string[];
      coverKey: string | null;
  };

  type CoverRecord = { key: string; blob: Blob };

  interface OfflineStore {
      getDownload(trackId: string): Promise<DownloadRecord | null>;
      putDownload(record: DownloadRecord): Promise<void>;
      deleteDownload(trackId: string): Promise<void>;
      listDownloads(): Promise<DownloadRecord[]>;
      getGroup(id: string): Promise<DownloadGroupRecord | null>;
      putGroup(group: DownloadGroupRecord): Promise<void>;
      deleteGroup(id: string): Promise<void>;
      listGroups(): Promise<DownloadGroupRecord[]>;
      getCover(key: string): Promise<Blob | null>;
      putCover(record: CoverRecord): Promise<void>;
  }
  ```
  `MemoryOfflineStore` implements it over `Map`s, with a documented note that
  it is a test double rather than a fallback the app ever selects.

- [ ] **Step 1: Write the failing tests** in `memory-offline-store.test.ts`:

```ts
test('a put download round-trips by track id', ...)        // putDownload → getDownload deep-equals
test('getDownload returns null for an unknown id', ...)     // → null, not undefined
test('listDownloads returns every stored record', ...)      // 3 puts → length 3
test('deleteDownload removes only its own record', ...)     // 2 puts, 1 delete → the other survives
test('a group round-trips with its member ids', ...)        // trackIds preserved in order
test('putDownload replaces an existing record', ...)        // same id twice → one record, latest wins
test('covers round-trip by key', ...)                       // putCover → getCover identity
```

- [ ] **Step 2: Run them and watch them fail**

Run: `cd apps/web && bun run test memory-offline-store`
Expected: FAIL — module not found.

- [ ] **Step 3: Write `records.ts`, `offline-store.ts` and `memory-offline-store.ts`** to the signatures above. Types carry doc comments saying *why* the snapshot is denormalized; the interface is the only thing consumers import.

- [ ] **Step 4: Run the tests**

Expected: PASS, and `mise run check` clean.

- [ ] **Step 5: Commit** — `feat(web): add the offline metadata store seam`

---

### Task 2: The IndexedDB implementation

**Files:**

- Create: `apps/web/src/lib/offline/idb-offline-store.ts`

**Interfaces:**

- Consumes: `OfflineStore`, the record types from Task 1.
- Produces: `class IdbOfflineStore implements OfflineStore`, plus
  `export const DB_NAME = 'amaterasu-offline'` and `export const DB_VERSION = 1`.

**Schema, version 1 — all four stores created now:**

| Object store | keyPath |
|---|---|
| `downloads` | `trackId` |
| `download_groups` | `id` |
| `covers` | `key` |
| `outbox` | `id`, `autoIncrement: true` |

`outbox` is created here and used by no one until the next plan (the
Outbox, which uses it at version 1 as planned). Creating it
now means that plan ships without a version bump and an upgrade path — the
same instinct as a backward-compatible migration.

- [ ] **Step 1: Implement `IdbOfflineStore`.** One lazily-opened connection
      shared by all calls; `onupgradeneeded` creates the four stores above; each
      method wraps one transaction and resolves on `oncomplete`, rejects on
      `onerror`. No unit test: `environment: 'node'` has no `indexedDB`, and the
      repo does not carry a fake for it. It is pinned by the checklist instead,
      the way the service worker is.

- [ ] **Step 2: Verify it compiles under the real DOM types**

Run: `mise run check`
Expected: 0 errors, 0 warnings. `svelte-check` is what proves the IDB types
line up, since no test can.

- [ ] **Step 3: Commit** — `feat(web): store offline metadata in IndexedDB`

---

### Task 3: The blob seam

**Files:**

- Create: `apps/web/src/lib/offline/blob-store.ts`
- Test: `apps/web/src/lib/offline/blob-store.test.ts`

**Interfaces:**

- Produces:
  ```ts
  interface BlobStore {
      put(key: string, body: ReadableStream<Uint8Array>, onProgress: (n: number) => void): Promise<void>;
      getUrl(key: string): Promise<string>;
      delete(key: string): Promise<void>;
      has(key: string): Promise<boolean>;
      usage(): Promise<number>;
  }
  ```
  plus `class MemoryBlobStore implements BlobStore`, which accumulates chunks
  in a `Map<string, Uint8Array[]>` and reports progress per chunk.

- [ ] **Step 1: Write the failing tests:**

```ts
test('put reports cumulative bytes as chunks arrive', ...)   // 3 chunks of 10 → onProgress 10, 20, 30
test('has is false before put and true after', ...)
test('usage sums the bytes of every stored key', ...)
test('delete removes the key and its bytes from usage', ...)
test('a put that rejects mid-stream stores nothing', ...)    // has() false, usage() 0
```

- [ ] **Step 2: Run them and watch them fail**

- [ ] **Step 3: Write `blob-store.ts`.** The last test is the contract that
      matters: a partial write must leave no key behind, because Task 5 relies
      on it to keep an interrupted download re-downloadable.

- [ ] **Step 4: Run the tests** — Expected: PASS.

- [ ] **Step 5: Commit** — `feat(web): add the blob store seam`

---

### Task 4: The OPFS implementation and the runtime choice

**Files:**

- Create: `apps/web/src/lib/offline/opfs-blob-store.ts`
- Create: `apps/web/src/lib/offline/offline-storage.ts`

**Interfaces:**

- Consumes: `BlobStore`, `OfflineStore`, `IdbOfflineStore`.
- Produces: `class OpfsBlobStore implements BlobStore`, and
  `getOfflineStorage(): { store: OfflineStore; blobs: BlobStore }` — a lazy
  singleton, the single place the real implementations are named.

- [ ] **Step 1: Implement `OpfsBlobStore`** over
      `navigator.storage.getDirectory()`: one directory handle, one file per
      key, `createWritable()` for streaming writes, `getFile()` for reads.
      `getUrl()` returns `URL.createObjectURL(file)` — the caller owns revoking
      it, which Task 6 does. On a failed or aborted write, remove the file
      before rethrowing, matching the contract Task 3 pinned.

- [ ] **Step 2: Implement `getOfflineStorage()`** — constructs `IdbOfflineStore`
      and `OpfsBlobStore` once and returns the same pair thereafter.

- [ ] **Step 3: Verify it compiles** — `mise run check` at 0/0.

- [ ] **Step 4: Commit** — `feat(web): store downloaded audio in the OPFS`

---

### Task 5: The download queue

**Files:**

- Create: `apps/web/src/lib/state/downloads.svelte.ts`
- Test: `apps/web/src/lib/state/downloads.test.ts`

**Interfaces:**

- Consumes: `OfflineStore`, `BlobStore`, `requestPersistentStorage` from
  `$lib/state/storage-persistence`, `mediaUrl` from `$lib/config`.
- Produces:
  ```ts
  type DownloadDeps = {
      store: OfflineStore;
      blobs: BlobStore;
      fetch: typeof fetch;
      requestPersistence: () => Promise<boolean>;
  };

  class Downloads {
      progress: Record<string, number>;          // $state, trackId → 0..1
      statusOf(trackId: string): DownloadStatus | null;
      constructor(deps: DownloadDeps);
      enqueueTrack(track: TrackResponse, groupId?: string): void;
      enqueueAlbum(albumId: string, name: string, tracks: TrackResponse[], coverUrl: string | null): void;
      remove(trackId: string): Promise<void>;
  }
  function getDownloads(): Downloads;             // lazy singleton over getOfflineStorage()
  ```

**Behaviour the tests pin:** concurrency is **2**; bytes come from
`/api/tracks/{id}/download?profile=original`; the `DownloadRecord` is written
`done` only after `blobs.put` resolves; `requestPersistence()` is called once,
before the first byte of the first download, never at app boot — a browser
grants persistence on engagement, and spending the call at boot wastes it.

- [ ] **Step 1: Write the failing tests** with fakes from Tasks 1 and 3:

```ts
test('two downloads run at once and the third waits', ...)      // deferred fetches; 2 in flight, 3rd starts on the first resolve
test('progress reaches 1 and the record lands done', ...)
test('persistence is requested once, before the first byte', ...) // call order asserted, and once across two enqueues
test('a failed blob write leaves the track re-downloadable', ...) // status 'error', no blob key, enqueue again works
test('a 404 marks the track error without stalling the queue', ...) // the next queued track still runs
test('enqueueAlbum writes a group with every member id', ...)
test('re-enqueueing a done track does not fetch again', ...)
test('remove deletes the record and the blob', ...)
```

- [ ] **Step 2: Run them and watch them fail**

- [ ] **Step 3: Implement `Downloads`.** Dependencies are injected through the
      constructor, matching `Connectivity`; `getDownloads()` is the only place
      that reaches for the real ones.

- [ ] **Step 4: Run the tests** — Expected: PASS, `mise run check` clean.

- [ ] **Step 5: Commit** — `feat(web): add the download queue`

---

### Task 6: The player resolves its own URL

**Files:**

- Create: `apps/web/src/lib/offline/resolve-stream-url.ts`
- Test: `apps/web/src/lib/offline/resolve-stream-url.test.ts`
- Modify: `apps/web/src/lib/player/player.svelte.ts` (`streamUrl`, line 69)

**Interfaces:**

- Produces:
  ```ts
  type ResolvedUrl = { url: string; isLocal: boolean };
  function resolveStreamUrl(
      track: TrackResponse,
      store: Pick<OfflineStore, 'getDownload'>,
      blobs: Pick<BlobStore, 'getUrl'>,
  ): Promise<ResolvedUrl>;
  ```
  A `done` record whose blob exists yields the object URL with
  `isLocal: true`; anything else yields `mediaUrl('/api/tracks/{id}/stream')`
  with `isLocal: false`.

**The player change:** `streamUrl` stops being `$derived` and becomes
`$state<string | null>`, assigned by a private `#resolveCurrentUrl()` that runs
when `currentItem` changes. It revokes the previous object URL — and only one
it created, tracked alongside the URL — before assigning the next. Resolving to
the same URL for the same track must not reassign, because assigning `src`
restarts the element.

**Assign once.** Do not assign the remote URL first and swap a local one in
when it resolves: a swap after the element has started restarts the track from
zero. `streamUrl` stays `null` for the one read it takes to resolve, which is
what `<audio>` already tolerates between tracks.

**`PlayerState` must stay constructible in `environment: 'node'`.**
`player-queue.test.ts` does `new PlayerState()` and calls `playQueue()`, which
is what triggers resolution — and node has no `indexedDB`, no
`navigator.storage` and no `URL.createObjectURL`. So:

```ts
type StreamUrlResolver = (track: TrackResponse) => Promise<ResolvedUrl>;
class PlayerState { constructor(resolve?: StreamUrlResolver) { … } }
```

The default resolver reaches for `getOfflineStorage()` **lazily, inside the
call**, and catches anything it throws, falling back to the remote URL. A
player that cannot read the offline store is a player that streams, not a
player that breaks.

- [ ] **Step 1: Write the failing tests** for `resolveStreamUrl`:

```ts
test('a downloaded track resolves to its local object URL', ...)        // isLocal true
test('a track with no record resolves to the remote stream URL', ...)   // isLocal false
test('a record in error state resolves remote', ...)
test('a done record whose blob is missing resolves remote', ...)        // the repair path
test('a resolver that throws falls back to the remote URL', ...)        // node, and a broken store
```

- [ ] **Step 2: Run them and watch them fail**

- [ ] **Step 3: Implement `resolveStreamUrl`**, then wire the player: resolved
      state, revoke-before-assign, no reassignment for an unchanged URL.

- [ ] **Step 4: Run the whole suite** — `player-queue.test.ts` and
      `player-persistence.test.ts` must stay green without being edited. They
      run in node and construct `PlayerState` directly, so they are the test
      that the lazy, fault-tolerant default resolver works. `streamUrl`'s type
      is unchanged (`string | null`), so its consumers are untouched.

- [ ] **Step 5: Commit** — `feat(web): play a downloaded track from local storage`

---

### Task 7: The CORS attribute the analyser needs

**Files:**

- Modify: `apps/web/src/lib/components/player/player-bar.svelte` (the `<audio>` element, line 59)

- [ ] **Step 1: Add `crossorigin="anonymous"`** to the element, with a comment
      naming the trap: `createMediaElementSource()` on a cross-origin element
      without CORS approval outputs **silence** rather than raising, which kills
      playback and not merely the visualizer. Same-origin requests still send
      credentials under `anonymous`, so today's cookie-authenticated stream is
      unaffected; `blob:` URLs are same-origin too. The cross-origin case
      arrives with P6, which must pair this with `Access-Control-Allow-Origin`
      and a credential the URL can carry — a cookie will not cross origins.

- [ ] **Step 2: Verify** — `mise run check` at 0/0. The real proof is the
      checklist row in Task 9: playback audible *and* visualizer animating.

- [ ] **Step 3: Commit** — `fix(web): mark the audio element cross-origin aware`

---

### Task 8: A signed-in shell that opens offline

**Files:**

- Create: `apps/web/src/lib/services/offline-identity.ts`
- Modify: `apps/web/src/lib/services/auth-guard.ts`
- Test: `apps/web/src/lib/services/auth-guard.test.ts` (extend)
- Modify: `apps/web/src/routes/(protected)/+layout.ts`

**Interfaces:**

- Produces:
  ```ts
  // offline-identity.ts — a cached profile, not a credential
  function readCachedUser(): CurrentUserResponse | null;
  function writeCachedUser(user: CurrentUserResponse): void;
  function clearCachedUser(): void;

  // auth-guard.ts — alongside the existing classifyGuardResult
  type SessionResolution =
      | { kind: 'authenticated'; user: CurrentUserResponse; stale: boolean }
      | { kind: 'login' }
      | { kind: 'offline' }
      | { kind: 'error' };

  function resolveSession(
      status: number | null,
      user: CurrentUserResponse | null,
      cached: CurrentUserResponse | null,
  ): SessionResolution;
  ```
  Online and authenticated → `authenticated` with `stale: false`. Offline with
  a cached profile → `authenticated` with `stale: true`. Offline with none →
  `offline`. A 401 → `login`. Everything else → `error`.

**Why this matters beyond this plan:** today the protected layout calls
`error(503, …)` when offline, which unmounts the layout — no sidebar, no player
bar. P4's walkthrough confirmed it in the browser. The next plan's Downloads
view lives in that layout, so it would be unreachable exactly when it is
needed.

- [ ] **Step 1: Write the failing tests** in `auth-guard.test.ts`:

```ts
test('offline with a cached profile authenticates as stale', ...)
test('offline with no cached profile stays offline', ...)
test('a 401 resolves to login even with a cached profile', ...)
test('a 401 clears the cached profile', ...)          // the server's answer wins
test('an online success refreshes the cached profile', ...)
test('a 500 resolves to error, cache untouched', ...)
```

- [ ] **Step 2: Run them and watch them fail**

- [ ] **Step 3: Implement `offline-identity.ts`** — `localStorage`, one key, every
      read and write wrapped in try/catch (private mode throws), a corrupt value
      read as `null`. It holds display data only: the session cookie remains the
      credential, and a cached profile grants no server access.

- [ ] **Step 4: Implement `resolveSession()`** and use it in
      `(protected)/+layout.ts`: `stale: true` returns the cached user with
      `recentPlaylists: []`, so the shell renders offline instead of erroring.
      The `(auth)` and admin guards keep `classifyGuardResult` — an admin area
      backed by a stale profile is not something this plan should invent.

- [ ] **Step 5: Run the suite** — Expected: PASS, `mise run check` clean.

- [ ] **Step 6: Commit** — `feat(web): open the app offline with a cached profile`

---

### Task 9: The download affordance and the checklist

**Files:**

- Create: `apps/web/src/lib/components/offline/download-button.svelte`
- Modify: the album detail page and the track row to use it
- Create: `docs/offline-playback-checklist.md`

- [ ] **Step 1: Build `download-button.svelte`** — an icon button bound to
      `getDownloads()`, showing queued / a progress ring / done / failed, with
      a retry on the failed state. Compact: it sits in rows that already exist,
      and adds no new section to any page.

- [ ] **Step 2: Place it** on the album detail header (downloads the album as a
      group) and on the track row (downloads one track). Follow the row's
      existing action pattern rather than introducing a new one.

- [ ] **Step 3: Write `docs/offline-playback-checklist.md`** in the shape of
      `docs/pwa-shell-checklist.md`, unticked, with at least these rows:

```
- Downloading an album shows progress and ends `done` for every track.
- DevTools → Application → IndexedDB holds the records; OPFS holds the files.
- Offline, a cold launch renders the signed-in shell, not the offline panel.
- Offline, a downloaded track plays, and seeking inside it works.
- Offline, the visualizer still animates while a local track plays. [Review Focus 5]
- Offline, a track that was never downloaded fails without breaking the player.
- Changing track 20 times leaves no object URLs behind. [Review Focus 3]
- Online, an undownloaded track still streams from the server.
- Killing the tab mid-download leaves that track re-downloadable, not `done`. [Review Focus 1]
- Signing out clears the cached profile: a cold offline launch no longer opens the shell. [Review Focus 4]
- Playback is audible — needs a human.
```

- [ ] **Step 4: Run the suite and `mise run check`** — Expected: green, 0/0.

- [ ] **Step 5: Commit** — `feat(web): add the download action and the P5 checklist`
