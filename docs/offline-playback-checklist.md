# Offline Playback Verification Checklist

P5's acceptance test. Plan: `docs/offline-playback-plan.md`. A row is ticked
only once it has been **seen in a browser against the built image**, not the
dev server: the service worker and the cached shell only exist in a production
build, and the unit tests run against in-memory fakes of IndexedDB and the
OPFS. A *cold launch* means pasting the URL into a fresh tab, not navigating to
it.

## Browser walkthrough: done 2026-11-05

Walked in Chrome (Claude in Chrome) against the shipped configuration:

- Image `amaterasu-p5-verify:latest` (`a282525109fc`), built from the tree at
  `9d7ced8`, with tickets 01 to 04 and their review fixes in it.
- Run as compose project `p5verify` on `http://localhost:4600`, with its own
  postgres and `/home/nilo/Music` mounted read-only. The initial scan produced
  **378 tracks, 12 albums, 18 artists**, matching P1 and P4.
- A fresh port on purpose. `localhost:4599` still holds P4's worker and
  `localStorage` in this Chrome, and P4 was caught out by exactly that kind of
  stale origin. Port 4600 started empty.
- Signed in as a **throwaway admin bootstrapped into the throwaway database**,
  `p5verify@test.local`, with a generated test password. The real
  `apps/server/.env` admin password was not read or used.
- Worker `activated` and controlling the page before any row was walked.

One row needed a human: whether playback is audible. **Confirmed by Nilo on
2026-11-05.** Every row is settled.

### Four substitutions, and why they are faithful

**The DevTools panels were read through their APIs, not their UI.** As in P4,
the extension drives pages, not the DevTools window. The IndexedDB and OPFS
rows were verified by `indexedDB.open` and `getAll` on every store, and by
walking `navigator.storage.getDirectory()`. These are the panels' data source,
not a proxy for it.

**"Offline" was a real server outage.** The app container was stopped, so
requests failed at the socket; each offline section probed `fetch` and got
`Failed to fetch`. `navigator.onLine` stays `true` in this setup, which is why
`api()`'s `status === null` is the app's offline signal.

**The 20 track changes used the player's own Next button through `.click()`.**
Same handler as a mouse click, without 20 tool round trips. The two real clicks
that matter, the first play and each album action, used the mouse, because
those are what a browser's autoplay rules care about.

**"Killing the tab" was closing it with a transfer stalled, not crashing it.**
Localhost finishes a track in under half a second, so a close would never land
mid-body. The server was frozen with `docker pause` right after the click, which
keeps the sockets open and stalls the bodies, and the tab was closed in that
state. That reaches a different path from the unit-tested failed download: the
page dies with no network error and no chance to run its cleanup. It is a tab
close, not a renderer crash or a power cut.

One limit of the rig: `requestAnimationFrame` ran at about 1 fps in this
automated window, though the page reported visible and focused. It limits how
many visualizer frames were sampled, not what they showed, and it says nothing
about how smooth the bars look to a person.

## Already verified automatically

Checked by machine, not in a browser.

- `mise run check` passes: cargo check, clippy, `svelte-check` at 0 errors and
  0 warnings, prettier and eslint clean.
- The frontend suite is 22 files / 167 tests green.

What these do **not** prove: anything about the real stores. `IdbOfflineStore`
and `OpfsBlobStore` have no unit tests by design, since vitest runs in node with
in-memory fakes. Their behaviour is proved only by the rows below.

## Downloading

- [x] Downloading an album shows progress and ends `done` for every track.
      Titan Souls, 26 FLAC tracks. The header counted up (`Downloading 1/26`,
      `2/26`, … sampled every 250 ms), and rows moved from a dim queued ring to
      a progress ring to a tick. The header ended on
      `Downloaded` after about 5 seconds, and survived a reload: the buttons
      hydrate from the store.
- [x] DevTools → Application → IndexedDB holds the records; OPFS holds the files.
      `amaterasu-offline`: **26** `downloads`, all `done`, profile `original`,
      each with the full track snapshot; **1** `download_groups` record,
      `album:dd8a4ba3-…`, 26 members, cover attached; **1** `covers` entry, a
      170,004-byte JPEG; `outbox` empty. OPFS `downloads/`: **26** files named
      `track%3A{uuid}`. Records and files both total **545,678,780 bytes**,
      equal to the sum of `file_size_bytes` in postgres, with no per-file
      mismatch.

## Offline

Rows here walked with the server stopped, except where a row says otherwise.
Because P5 has no Downloads view and album pages need the server, the restored
player queue is the only way to reach a local track from a cold launch. The
queue persists full track snapshots, so it needs no server.

- [x] Offline, a cold launch renders the signed-in shell, not the offline panel.
      Original tab closed, fresh tab, `/albums`: sidebar, player bar, and the
      restored track `Souls` with its cover and the downloaded tick. The cover
      came from the HTTP cache, so this is no evidence for the `covers` store,
      which nothing renders from yet. See the second defect below: the *main
      pane* shows a bare `Error / Network error`
      rather than the offline panel inside the shell. The shell opened, which is
      what this row asks; the pane is tracked elsewhere.
- [x] Offline, a downloaded track plays, and seeking inside it works.
      Real click on play: `src` a `blob:` URL, `readyState` 4, `currentTime`
      1.24 → 4.24 over three seconds, the whole file buffered. A seek to 70s
      landed at 70.29 and carried on to 72.30.
- [x] Offline, the visualizer still animates while a local track plays. [Review Focus 5]
      Yes, **with a limit**: this holds when a track list is already on screen,
      and there is nothing to see after a cold launch (first defect below).
      With the Titan Souls page loaded online and the server then stopped, Next
      moved to `Titans`, a local `blob:` track, and the bars drew on that row: 8
      of 8 samples above the 8% floor, all 8 distinct. After a cold launch the
      analyser itself still ran, reading non-zero and varying data on every
      frame (summed bins 307 to 590), so the audio graph is not silent on a
      `blob:` URL. Review Focus 5 is only half settled by this: its proof is
      audible *and* animating, and the audible half is the last row.
- [x] Offline, a track that was never downloaded fails without breaking the player.
      The queue ran on into The Last Spell, never downloaded. `src` fell back to
      the stream URL and the element reported
      `MEDIA_ELEMENT_ERROR: Format error`, paused at 0:00. No uncaught error or
      unhandled rejection, sidebar and bar intact, Next and Previous enabled.
      Previous went straight to `Credits`, from `blob:`, playing. See the third
      defect below for what the listener is told, which is nothing.
- [x] Changing track 20 times leaves no object URLs behind. [Review Focus 3]
      With `createObjectURL` and `revokeObjectURL` wrapped, 20 Next presses
      offline: every step from `blob:` and playing, **20 created, 20 revoked**,
      including the URL that predated the wrapper. A `fetch` of every URL seen
      found **exactly one** still alive, the current track's. Carrying on into
      the undownloaded track, the count stayed balanced: 24 created plus that
      first one, 25 revoked.

## Online, and interrupted

- [x] Online, an undownloaded track still streams from the server.
      `26. Sanctus Overdrive`, never downloaded: `src`
      `/api/tracks/337630bb-…/stream`, `crossOrigin` `anonymous`, `readyState`
      4, 2.27 → 5.27 over three seconds, and a seek to 60s landed. The server's
      access log shows **206** for it. That log is also the proof the local rows
      are local: across the whole walkthrough, this is the only track `/stream`
      was ever requested for, so no downloaded track touched the server.
- [x] Killing the tab mid-download leaves that track re-downloadable, not `done`. [Review Focus 1]
      Katana ZERO, 76 tracks, frozen at `Downloading 1/76`. Caught mid-write:
      track `f2b15c77-…`, 13,971,456 of 61,349,932 bytes in `….crswap`, the real
      file at 0 bytes, **no record**. Tab closed, server unfrozen, new tab: still
      no record, Chrome had removed the `.crswap`, and the row showed a plain
      download arrow while the one finished track kept its tick. Clicking it
      re-downloaded: `done`, 61,349,932 bytes, and the OPFS file's **SHA-256
      matches the file on the server**. A 0-byte stub was left between the kill
      and the retry (fourth defect below); the retry replaced it.

## Signing out

- [x] Signing out clears the cached profile: a cold offline launch no longer opens the shell. [Review Focus 4]
      Through the real menu: landed on `/login`, `/api/auth/me` 401,
      `amaterasu.cached-user` gone. Server stopped, fresh tab, `/albums`: the
      bare **"You're offline"** panel, with no sidebar and no player bar. Run
      against a signed-in cold launch of the same URL, which opened the shell,
      so the cached profile is what made the difference. Downloads and the
      player queue were still on the device (sixth defect below).

## Needs a human

- [x] Playback is audible — needed a human, not walked by the agent.
      **Confirmed by Nilo on 2026-11-05**: with the app container stopped,
      playback carried on. Nothing above could show this: the analyser reading
      non-zero says the graph has signal, not that sound leaves the speakers.
      The steps given were: in the same Chrome, sign in at
      `http://localhost:4600`, open Titan Souls, press Play, run
      `docker stop p5verify-amaterasu-1`, press Next, and listen. With this
      row, Review Focus 5 is settled.

      Ticket 02 records audible-online and visualizer as "everything works",
      from a human, before the offline shell landed. It did not cover the
      offline case above.

## Defects found during the walkthrough

**None block P5, and no code was changed in this ticket.** The **Status** line
on each was added on 2026-11-05, after the walkthrough, and records where it
stands now.

1. **After a cold offline launch the visualizer has nowhere to draw.**
   `AudioVisualizer` is only rendered by the track, album and playlist table
   cells, and offline those lists do not load, so the DOM holds no bars at all.
   The bar and the queue drawer do not use it. The analyser runs and nothing
   shows it. The next plan's Downloads view should fix this by being a track
   list that works offline; if it does not, this stays true.
   **Status:** fixed by the Downloads view. A group's page is a track list that
   renders offline, and on 2026-12-04 a cold offline launch reached it, played
   from `blob:`, and the bars moved on the playing row (seen by Nilo). See
   `docs/downloads-view-checklist.md`.
2. **The main pane reads `Error / Network error` on a cold offline `/albums`,**
   inside the shell rather than as the offline panel. Already tracked:
   `.scratch/offline-shell-recovery/issues/02-page-failures-say-what-happened.md`
   names these inline errors.
   **Status:** fixed by that ticket (`fa92c59`), after this walkthrough.
3. **A track that fails offline fails silently.** The player stops at 0:00 and
   stays there. `<audio>` has no `onerror`, so there is no message and no skip to
   the next downloaded track. Pressing Next or Previous recovers immediately, so
   this is a dead end rather than a break, but a listener with a mixed queue
   sees music simply stop.
   **Status:** fixed. A failed track now shows a toast and skips ahead, so a
   mixed queue reaches its next playable track, and playback stops once nothing
   is left to try. A failure while nothing is playing stays quiet, and play
   retries a failed track. Checked in a browser with streams answering 503: an
   album skipped two tracks and played the downloaded third.
4. **A killed download leaves a 0-byte stub in the OPFS.**
   `getFileHandle({ create: true })` runs before the write, and the cleanup that
   removes it cannot run in a dead tab. Harmless: no record points at it, a
   retry replaces it, and it costs no space. If the track is never retried the
   stub stays, so any later OPFS accounting or clear-all should walk the
   directory rather than the records.
   **Status:** still true, and now cleaned up. Clear-all walks the OPFS
   directory, and on 2026-12-04 it removed a real stub left by a killed Katana
   ZERO download. The storage total counts such bytes too. See
   `docs/downloads-view-checklist.md`.
5. **`navigator.storage.persisted()` was `false` after a 545 MB download,** so
   these downloads remain evictable. Eviction degrades safely, since a record
   with no bytes resolves to the stream, but offline that is a track that no
   longer plays. Seen once, on `localhost`; Chrome grants persistence on its own
   heuristics, so an installed PWA may well differ. Worth checking in P6.
   **Status:** open, for P6.
6. **Signing out keeps the downloads and the player queue.** 28 records and 28
   files survived, as did `amaterasu-player-state`, and the tab title still
   named the last track on `/login`. The plan only asks for the cached profile
   to clear, so this is not a Review Focus 4 failure, but on a shared browser
   the next account inherits the last one's library snapshots and queue. Worth
   an explicit decision when the Downloads view lands.
   **Status:** decided 2026-11-05: signing out clears the queue and the title,
   and downloads stay. Checked in a browser with a save pending from a track
   change: the queue stayed gone past the debounce, the title reset, the
   download's record and file survived, and signing back in opened an empty
   player.
7. **Cosmetic:** the header's `Downloading 5/26` and `Downloaded` labels are wide
   enough at a 1146px viewport to wrap `Edit (admin)` onto a second line, which
   moves the track table down when a download starts.
   **Status:** fixed. The button now reads `5/26` while busy, with the full
   label for screen readers, and `Saved` when done, neither wider than
   `Download`. The table stayed put through every state at 1146px.

**Expected, not defects:** a killed album does not resume. The other 74 Katana
ZERO tracks were simply never started, the group record still lists all 76, and
the header reads `Download` so it can be started again. The plan rules out
resume. The re-downloaded track has `groupId: null` because the single-track
action fetched it; the group's `trackIds` is the authority on membership.

## Test data left behind in the throwaway stack

An admin `p5verify@test.local` in stack `p5verify`. None of it touches your own
data. In this Chrome, the origin
`http://localhost:4600` holds 621 MB of downloaded audio, which goes when
that site's data is cleared. To tear the stack down:

```
docker compose -p p5verify down -v
docker image rm amaterasu-p5-verify:latest
```
