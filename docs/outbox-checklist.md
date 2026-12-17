# Outbox Verification Checklist

The browser acceptance test for `.scratch/outbox/`. A row is ticked only once
it has been **seen in a browser against the built image**, not the dev server.
The unit tests run the Outbox against an in-memory store and injected senders,
so only these rows show the real IndexedDB store, the real server and a real
outage together. Server-side results were read with `psql` from the throwaway
database's `track_plays` and `track_favorites`.

## Browser walkthrough: done 2026-12-04

Walked in Chrome (Claude in Chrome) against the shipped configuration:

- Image `amaterasu-ob04-verify:latest` (`bac2253dfbcb`), built from the tree at
  `3daf4c2`, with tickets 01 to 03 and their review fixes in it. That includes
  the account key being the user id, a live success deleting a waiting toggle,
  and replay checking that an entry still exists before sending it.
- Run as compose project `ob04verify` on `127.0.0.1:4604`, with its own postgres
  and `/home/nilo/Music` mounted read-only. The scan produced **378 tracks, 12
  albums, 18 artists**, as on earlier walks.
- The browser used `http://localhost:4605`, a small local proxy in front of the
  app (see below). This was a fresh origin, so it started with no worker,
  storage or cached user.
- Two **throwaway accounts bootstrapped into the throwaway database**:
  `outbox04a@test.local` (the admin, from `ADMIN_EMAIL`) and
  `outbox04b@test.local` (created by A through `POST /api/admin/users`). Both
  had generated test passwords. No real account was used.
- The worker was `activated` and controlling the page, and IndexedDB
  `amaterasu-offline` was at version **1** with `outbox` empty, before any row
  was walked.
- Test data: album *Sword & Sworcery LP* (27 tracks), downloaded so it plays
  during an outage.

### Substitutions, and why they are faithful

**"Offline" was a real server outage.** The app container was stopped, so
requests failed at the socket. Each outage probed `fetch('/api/auth/me')` and
got `Failed to fetch`. `navigator.onLine` stayed `true` throughout, so no row
depended on a connectivity event.

**A lost response was a proxy that forwards a scrobble and drops the answer.**
The proxy is a throwaway script, not part of the repo. It sends the scrobble on,
waits for the server's answer, then closes the client's connection without
sending it. The play lands on the server, and the page sees `Failed to fetch`,
which is the same `status === null` a real lost response gives. Its other modes
were `pass`, `block-outbox` (scrobbles and favourite changes get no response
and never reach the server) and `gateway` (an unreachable server answers 502).
Its log of every request is what the idle rows read.

**Buttons were pressed with `.click()`.** As in the Downloads view walk, the
renderer does not paint in this automated window: screenshots time out and
mouse clicks do not land. Chrome's autoplay rule needs a user gesture, and one
real key press through the extension gave the page that before playback.
Dropdown menus open on `pointerdown`, so the sidebar's menu got that event
before its **Sign out** item was clicked.

**A play was the player crossing its threshold by a seek.** Each play set
`currentTime` just past half the track, and the player's own `timeupdate`
handler scrobbled it. This is the same code path as listening, without waiting
minutes per track.

**Requests were read through a `fetch` wrapper and the proxy log.** A wrapper
on `window.fetch` recorded each scrobble and favourite request with its body
and status. The proxy log has the server-side view.

**IndexedDB was read through `indexedDB.open` and `getAll`.**

**An expired session was its rows deleted from `sessions`** in the throwaway
database while the app was down.

**A deleted track and album were rows deleted from `tracks` and `albums`** in
the throwaway database, which is what the server's 404 and missing-context
rules check.

**The tab goes hidden between tool calls.** This window reports `hidden` about
20 seconds after the last tool call and `visible` again on the next one, which
was seen with a `visibilitychange` log. So the 30 second timer runs only while a
call is in progress. Rows that rely on the timer kept a call running across it,
and the rows below say which trigger sent each replay.

## Already verified automatically

- `mise run check` passes at 0 errors and 0 warnings (tickets 01 to 03).
- The Outbox's unit tests cover each trigger, the answer table, oldest first,
  one replay at a time, the hidden tab, queueing on `null` only, and the
  favourite rules (`apps/web/src/lib/state/outbox.test.ts`).
- Ticket 01 was checked against a real server and database, including the
  migration on a database with existing plays.

## Plays (ticket 02)

- [x] In the browser, plays during a real outage land in `track_plays` at their
      real times, once the server returns, with no action.
      Online first: a live scrobble sent `clientPlayId` and **no `playedAt`**,
      answered 204. App stopped at 12:17:58. Three plays crossed their
      threshold at 12:18:06, 12:18:26 and 12:18:45. Each live attempt got
      `Failed to fetch`, and each was stored in `outbox` with A's user id, its
      `clientPlayId` and its `playedAt`. The timer retried at 12:18:36 and
      12:19:06, sent the oldest entry with **both** fields, got no response and
      stopped. App started at 12:19:22 and was healthy at 12:19:28. With nothing
      touched, the three scrobbles went at **12:19:36** and got 204. In
      `track_plays`, `played_at` was `12:18:06.067`, `12:18:26.067` and
      `12:18:45.677`, the moments they were played, under the same
      `client_play_id`s. `outbox` was then empty.
- [x] In the browser, a mid-session outage with `navigator.onLine` true replays
      too.
      The same run. The session was never stale: no navigation, the page loaded
      online, and `navigator.onLine` was `true` throughout. The replay at
      12:19:36 was the 30 second timer, on the cadence of the failed retries at
      12:18:36 and 12:19:06, not a connectivity or visibility event.

## Favourites (ticket 03)

- [x] In the browser, a favourite made during a real outage survives a reload
      and reaches `track_favorites` once the server returns.
      App stopped. On *Dark Flute*, the heart was toggled three times: on, off,
      on. The requests were PUT, DELETE and PUT, all `Failed to fetch`. The heart
      ended filled, no toast showed, and `outbox` held **one** entry,
      `favorite: true`. A cold load of the Downloads group page, still offline,
      showed *Dark Flute* as "Remove from favorites" and its neighbours unset.
      The launch replay then failed and kept the entry. App started at 12:20:48.
      The tab had gone hidden, so the timer stopped as specified. On the next
      tool call it turned visible, and at **12:21:57** that visibility trigger
      sent PUT and got 204. `track_favorites` gained one row, A and *Dark
      Flute*, and `outbox` was empty.

## Replay against a real server (ticket 04)

- [x] A lost response is simulated by dropping an answer at a proxy, and the
      play counts once.
      Server up, proxy in `drop-scrobble`. A live play of *Com64* went through:
      the proxy logged `upstream 204, DROPPED answer`, and the page got `Failed
      to fetch` and queued the entry (`clientPlayId` `fb70b0fd-…`, `playedAt`
      `12:23:28.989Z`). `track_plays` already had **1** row with that id. Proxy
      back to `pass`. The timer replayed it at 12:23:59 with both fields and got
      **204**. `track_plays` still had **1** row for that id, stamped
      `12:23:29.010`, the live attempt's server time, and **1** row for the
      track. `outbox` was empty.
- [x] A replay for a deleted track and for a deleted album leaves the rest of
      the outbox moving.
      App stopped. Queued in order: a play of *Battles, Pt. 1*, a favourite of
      the same track, then plays of *Lone Star* and *Unknowable Geometry*. All
      had the Sword & Sworcery album as context. With the app down, deleted
      *Battles, Pt. 1* from `tracks` and the album from `albums`. App started.
      The replay sent all four in order. The scrobble got **404**, the favourite
      got **404**, and the two plays behind them got **204**. Both 404s were
      dropped and logged (`Outbox entry rejected, dropped`, twice). The
      favourite's heart went back to "Add to favorites". In `track_plays`, the
      two plays landed at `12:24:42.302` and `12:24:47.598` with
      `context_album_id` **null**. There was no `track_favorites` row for the
      deleted track. The server logged the 404s in its access log only, with no
      database error.
- [x] An expired session keeps its entries, and signing in again sends them.
      App stopped. Queued a play of *How We Get Old* and a favourite of *Lone
      Star*. Deleted A's 2 rows from `sessions`, then started the app. The timer
      replay sent the play and got **401**. It kept both entries and stopped, so
      the favourite was not sent. A fresh load of `/albums` landed on
      `/login?redirectTo=/albums`, with both entries still in `outbox`. Signing
      in through the form sent the play (204) and the favourite (204) at
      12:27:04, **150 ms after sign-in**. `track_plays` had the play at
      `12:25:58.52`, its real time. `track_favorites` had the favourite.
- [x] A second account signing in sends none of the first account's entries.
      Proxy in `block-outbox`. A queued a play of *How We Get Old* and a
      favourite of *Mushrooms*, both stamped `c464399d-…` (A's id). A signed out
      through the sidebar menu. `amaterasu.cached-user` was gone, and both
      entries stayed. Proxy back to `pass`. B signed in, and the page stayed
      visible for 40 s, past a timer period. The proxy logged B's sign-in and a
      home request, and **no** scrobble or favourite. Both of A's entries were
      still in `outbox`. On the Downloads group page, B's *Mushrooms* heart read
      "Add to favorites", so A's waiting change was not shown to B. The
      database had no play or favourite for B. B signed out and A signed in, and
      A's play and favourite went **70 ms and 85 ms after sign-in**, both 204.
- [x] An idle app with an empty outbox sends no extra requests.
      Twice. First, freshly signed in with nothing ever queued: **0** requests in
      75 s, with the tab visible and focused at the start. Second, after the
      replays above had emptied `outbox`: a call held the tab `visible` for 42 s
      (checked every 5 s), and the proxy logged **0** requests in that window.

## Gateway errors (ticket 05)

Walked 2026-12-04 the same way, with these differences: image
`amaterasu-ob05-verify:latest` (`525979993f5a`), built from the tree at
`eb74aa0`, run as compose project `ob05verify` on `127.0.0.1:4606`; one
throwaway account, `outbox05a@test.local` (the admin, generated test password);
and the browser on a fresh origin, `http://localhost:4607`, through a throwaway
proxy that answers **502** whenever the app cannot be reached, as the image's
nginx does. Test data: *The Last Spell Soundtrack* (2 tracks), downloaded.

Chrome refused `play()` without a user gesture this time: neither a key press
nor a click through the extension counted. So the play was a **seek on the
paused audio element** past half the track. The browser fires `timeupdate` on
a seek, and the player's own handler scrobbled from it, the same code path as
listening.

- [x] In the browser, with a proxy answering 502 for a stopped server, a play
      and a favourite are queued and reach the database once the server
      returns.
      App stopped at 12:36:52; the proxy answered `/api/auth/me` with 502. A
      play of *Sanctus Overdrive* from `blob:` at 12:37:56 sent its scrobble,
      got **502**, and was **queued** with A's id, its `clientPlayId` and
      `playedAt`. The heart on *Commander_s Theme* was toggled on: PUT got
      **502**, the heart stayed "Remove from favorites", **no toast** showed,
      and `outbox` held the favourite entry behind the play. App started,
      reachable at 12:38:15. At **12:38:26**, 30 s after the play was queued,
      the timer sent the scrobble with both fields and the favourite, both
      **204**. `track_plays` had the play at `12:37:56.782`, its real time,
      under the same `client_play_id`, with the album as context.
      `track_favorites` had the favourite. `outbox` was empty.

## Defects found during the walkthrough

No code was changed in ticket 04.

1. **A server behind a proxy that answers 502 loses plays and reverts
   favourites.** The Outbox queues only on `status === null`. The image runs
   nginx in front of the Rust server (`PRODUCTION.md`, "nginx (port 3000)"),
   and many installs add their own reverse proxy. Either one answers 502 while
   the server is down or restarting, not a dropped connection. Seen with the
   proxy in `gateway` mode and the app stopped: the page treated the session as
   offline, since `auth-guard.ts` reads 502, 503 and 504 as offline through
   `isGatewayFailure`. A play of *Doom Sock* from `blob:` still sent its
   scrobble, got **502**, and was **not queued**. A favourite toggle got 502,
   **reverted**, and showed a "Bad Gateway" toast. This follows the spec's
   letter, which rules out "Queueing a live failure that got a response, such
   as a 5xx". But it defeats user stories 3, 8 and 16 in this app's own
   deployment, and it contradicts the auth guard's reading of the same status.
   **Status:** fixed in ticket 05. The spec now counts a 502, 503 or 504 as
   no response, and the Outbox and the auth guard share `isServerUnreachable`.
   Re-walked above, under "Gateway errors (ticket 05)".

**Expected, not defects:**

- A scrobble answered 401 live, during an expired session, is not queued. The
  spec queues only unanswered mutations. The expired-session row is about
  entries already waiting.
- When no Loki is configured, the server's fallback log of a client warning
  prints the message (`Outbox entry rejected, dropped`) but not its context
  (`kind`, `trackId`, `status`). That is the existing client-log fallback, not
  the Outbox. The context goes to Loki where it is configured.
- The scan logged one failed file (`11 Original Inhabitants.mp3`, a hash
  collision), as on every earlier walk of this library.

## Test data left behind

The throwaway stack, its volumes and the image were removed after the walk:

```
docker compose -p ob04verify down -v
docker image rm amaterasu-ob04-verify:latest
```

The ticket 05 stack was removed the same way (`ob05verify`,
`amaterasu-ob05-verify:latest`). The origin `http://localhost:4607` still holds
the 2 downloaded *Last Spell* tracks and an empty `outbox`.

In this Chrome, the origin `http://localhost:4605` still holds the 27
downloaded Sword & Sworcery tracks and an empty `outbox`. They go when that
site's data is cleared.
