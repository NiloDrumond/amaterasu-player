# Downloads View Verification Checklist

The browser acceptance test for `.scratch/downloads-view/`. A row is ticked
only once it has been **seen in a browser against the built image**, not the
dev server. The unit tests run against in-memory fakes of IndexedDB and the
OPFS, so only these rows prove the real stores. A *cold launch* means a fresh
tab opened on the URL, not in-app navigation.

## Browser walkthrough: done 2026-12-04

Walked in Chrome (Claude in Chrome) against the shipped configuration:

- Image `amaterasu-dl09-verify:latest` (`2cbb17f840d1`), built from the tree at
  `515812a`, with tickets 01 to 08, 10 and the review fixes in it.
- Run as compose project `dl09verify` on `http://localhost:4603`, with its own
  postgres and `/home/nilo/Music` mounted read-only. The scan produced **378
  tracks, 12 albums, 18 artists**, as on earlier walks.
- A fresh port, so the origin started with no worker, storage or cached user.
- Signed in as a **throwaway admin bootstrapped into the throwaway database**,
  `dl09verify@test.local`, with a generated test password. The real admin was
  not used.
- Worker `activated` and controlling the page before any row was walked.

Test data: album **Frostpunk** (11 WAV tracks), playlist **DL09 Mix** (one track
from *The Last Spell Soundtrack*, which has no cover, then two Frostpunk tracks),
playlist **DL09 Cover** (two *Isles of Sea and Sky* tracks), one Single from
*Sword & Sworcery*, **Titan Souls** (26) and **Katana ZERO** (76) for the killed
downloads.

### Substitutions, and why they are faithful

**"Offline" was a real server outage.** The app container was stopped. Every
offline section probed `fetch('/api/auth/me')` and got `Failed to fetch`.

**Buttons were pressed with `.click()`.** In this automated window the renderer
does not paint: screenshots time out and `requestAnimationFrame` ran **0 times
in 3 seconds**, so mouse clicks did not land. `.click()` runs the same handler.
The one press where a real gesture matters, starting playback under Chrome's
autoplay rule, used a real click on the player bar's Play, and later plays
reused that page's activation through in-app navigation.

**DevTools panels were read through their APIs.** IndexedDB rows used
`indexedDB.open` and `getAll`/`count` on every store; OPFS rows walked
`navigator.storage.getDirectory()`.

**"Killing the tab" was closing it with transfers stalled.** The server was
frozen with `docker pause` as soon as its access log showed a finished track
transfer, and the tab was closed in that state, then the server unpaused.

**The HTTP cache was not cleared.** The extension cannot clear it. Instead, each
cover row shows the `<img>` `src` is a `blob:` URL from the covers store, which
never touches the HTTP cache, and the network log of the offline cold launch
holds no request matching `cover`.

**The outbox held a planted marker.** The Outbox is a separate spec and nothing
writes to it yet, so a marker record was put in the `outbox` store by hand
before clear-all.

**The visualizer was judged by a human.** With no animation frames, the bars sat
at their 8% floor in the automated window, which says nothing about the page.

## Already verified automatically

- `mise run check` passes at 0 errors and 0 warnings.
- The web suite is 29 files / 324 tests green.

## Downloads page (ticket 01)

- [x] The sidebar and the offline panel both link to `/downloads`.
      Sidebar link present signed in, online and offline. On an offline cold
      launch of `/albums`, the panel's **Downloads** link reached the page.
- [x] Groups show name, `n of m`, and size; Singles show a track count.
      `DL09 Cover 2 of 2 · 31 MB`, `DL09 Mix 3 of 3 · 106 MB`,
      `Frostpunk (Original Soundtrack) 11 of 11 · 475 MB`, `Singles 1 track · 2 MB`.
- [x] With nothing downloaded, the page is a single line of text.
      After clear-all: `Nothing downloaded yet.`

## Group page plays offline (ticket 02)

- [x] With the server down, a cold launch reaches a group, plays a track, and
      the visualizer draws on its row.
      Fresh tab on `/downloads` with the app stopped: shell, all four entries.
      Titan Souls listed 26 rows. A row click loaded `blob:`, `readyState` 4, and
      after a real click on Play `currentTime` went 2.96 → 6.96 over 4 s.
      **Audible playback with the bars moving on the playing row confirmed by
      Nilo on 2026-12-04** (on the Singles page, server stopped).
- [x] Playing sets the origin: album, playlist, none for Singles.
      `amaterasu-player-state` held `{"albumId":"16e9ff40-…"}` from Titan Souls,
      `{"playlistId":"3d5a673b-…"}` from DL09 Mix, and `{}` from Singles. Each
      played from `blob:`.

## Covers offline (ticket 03)

- [x] With the server down, the player bar and the Downloads pages show
      artwork, and no cover is requested.
      Offline cold launch: three `<img>` on `/downloads`, all `blob:` and
      decoded (3000, 400 and 700 px wide). The player bar's cover was `blob:`
      (700 px), and on Singles both covers were `blob:` (600 px). The network log
      of that tab had no request matching `cover`; its only `/api/` requests were
      `auth/me` and `client-logs`, both 503 from the worker.
- [x] A single-track download stores its album's cover.
      Downloading one *Sword & Sworcery* track added `album:19b8abbf-…` to
      `covers`.
- [x] A playlist group uses its first track's album cover.
      DL09 Cover's `coverKey` is `album:d85eff8d-…`, its first track's album.
      DL09 Mix's is `null` because its first track's album has `coverUrl: null` on
      the server, so the page draws no cover for it.

## Removing a group (ticket 04)

- [x] Removing an album that shares a track with a downloaded playlist keeps
      that track in OPFS.
      Removed Frostpunk from its group page. The group went, and records fell
      from 15 to 6. The 9 tracks only Frostpunk wanted went from records and
      OPFS. The 2 tracks DL09 Mix lists kept their records and files. The
      Frostpunk cover stayed, because those 2 records still use it.

## Storage and clear-all (ticket 05)

- [x] The total counts stored bytes that have no record.
      A 5,000,000-byte file was planted in `downloads/` with no record. On
      reload, the total went from **737 MB** to **742 MB**.
- [x] Cancelling the confirmation changes nothing.
      Dialog: "Clear all downloads? … Unsent plays and favourites stay." Cancel
      left all 35 files. (The closed dialog stays in the DOM with
      `data-state="closed"` because its exit animation needs frames this window
      does not run.)
- [x] After a killed download and a clear-all, the OPFS directory is empty.
      Killed Katana ZERO, which left a real **0-byte stub**
      (`track%3Af517a28d-…`), plus the planted orphan. Then pressed Resume on
      Katana and pressed Clear all at **21 of 76**, while it was running. OPFS
      held **0 entries**, and `downloads`, `download_groups` and `covers` held 0.
      `outbox` still held its **1** marker. Rechecked 8 s later: still empty, so
      no cancelled download wrote anything back.

## Resume (ticket 06)

- [x] A killed album download resumes from the Downloads page and ends
      complete.
      Killed Titan Souls at 3 tracks. A fresh tab showed `Titan Souls 3 of 26`.
      The group page offered `Resume 3/26` and Remove, and listed 3 rows. Resume
      made 1 request for the album's tracks and **23** track downloads, then
      showed 26 rows. Resume disappeared, leaving Remove.

## Playlists (ticket 07)

- [x] A playlist downloads as a group in playlist order, and a track shared
      with an album group is fetched once.
      DL09 Mix recorded `playlist:3d5a673b-…` with its three ids in playlist
      order. Records went from 11 to 12, because its two Frostpunk tracks were
      already there.
- [x] Pressing again after a change fetches the new track, deletes the one that
      left, and stores the new name.
      On the server, added a track and renamed the playlist to "DL09 Mix v2".
      Update made **1** download, of the new track only, and the group took the
      new name. On the server, removed its first track. Update made **0**
      downloads, and the removed track's record and file both went. The button
      then read `Saved`.
- [x] A playlist downloads, then plays with the server down.
      See the ticket 02 rows: DL09 Mix v2 played offline from `blob:` with the
      playlist as origin.

## Shell rows rewalked (offline-shell-recovery)

- [x] Offline, with a cached user, a cold launch renders the signed-in shell.
      Fresh tab on `/albums` with the app stopped: sidebar, and the "You're
      offline" panel in the main pane, with its Downloads link.
- [x] Signing out clears the cached profile, the queue and the title, and keeps
      downloads.
      Through the sidebar menu: landed on `/login`. `/api/auth/me` returned 401,
      and `amaterasu.cached-user` and `amaterasu-player-state` were gone. The
      title reset to `Amaterasu Player`. The download's record and file
      survived.
- [x] After sign-out, an offline cold launch does not open the shell, and the
      panel has no Downloads link.
      Fresh tabs on `/albums` and `/downloads`: the bare "You're offline" panel,
      with no sidebar, no player bar and no links. This matches the spec's Out of
      Scope.

## Defects found during the walkthrough

1. **Removing a track from a playlist in the app always fails with 404.**
   `playlist-track-action-items.svelte` sends `row.playlistTrackId` to
   `DELETE /api/playlists/{id}/tracks/{tid}`, but `remove_track` deletes
   `WHERE pt.track_id = $2`, which is the track id. Seen while setting up the
   ticket 07 rows. Sending the track id gave 204. This predates the Downloads view
   (`f4d9e26`) and is outside its spec.
   **Status:** fixed on 2026-12-04. The playlist page now passes the row's track
   id. Checked against a rebuilt image: the row menu's "Remove from playlist" sent
   `DELETE …/tracks/7812a72d-…` and got 204. The row went, the server's playlist
   fell from 2 tracks to 1, and the "Track removed" toast showed.

**Expected, not defects:**

- The first killed download (Titan Souls) left no stub; the second (Katana ZERO)
  left one. Whether a stalled transfer has created its file yet depends on timing.
  Clear-all handled the stub either way.
- A record shared with a removed album keeps that album's `groupId`. Membership
  comes from the groups' `trackIds`, so it still lists under DL09 Mix, and a later
  removal of DL09 Mix deletes it as the removal rule says.

## Test data left behind in the throwaway stack

An admin `dl09verify@test.local` and the two DL09 playlists in stack
`dl09verify`. None of it touches your own data. In this Chrome, the origin
`http://localhost:4603` holds one 2 MB download, which goes when that site's data
is cleared. To tear the stack down:

```
docker compose -p dl09verify down -v
docker image rm amaterasu-dl09-verify:latest
```
