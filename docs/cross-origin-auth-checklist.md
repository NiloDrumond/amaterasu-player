# Cross-Origin Auth Verification Checklist

The walkthrough for `.scratch/cross-origin-auth/` (ticket 05). Spec:
`.scratch/cross-origin-auth/spec.md`, "Testing Decisions". The unit tests cover
the token, the credential order, CORS and the client in memory. Only this walk
shows the database-backed parts (session lookup by MAC, sign-out, `GET
/api/server`, the migration), nginx, and the bundle at `https://localhost`
talking to a Server on another origin.

A row is ticked once it has been **seen against a real Server, locally**. The
parts that need the deployed Server are listed at the end, for Nilo.

## Local walkthrough: done 2026-12-09

Walked by an agent, against the tree at `0a66810` (branch `mobile`, all of
tickets 01 to 04 and their review fixes):

- **Database:** a throwaway database `amaterasu_xo05` in the dev Postgres
  (`infra/docker-compose.yml`, service `db`), dropped afterwards. The dev
  database `amaterasu` was not touched.
- **Server:** a debug build of `apps/server` on `127.0.0.1:8080`, run from
  outside the repo so `apps/server/.env` was not loaded. `LIBRARY_PATH` was
  `/home/nilo/Music` and `MUSICBRAINZ_ENABLED=false`. The scan produced
  **367 tracks and 12 albums**.
- **Account:** one throwaway admin, `xo05@test.local`, bootstrapped from
  `ADMIN_EMAIL` with a generated password. No real account was used.
- **nginx:** `nginx:stable` in Docker with `--network host`, running
  `infra/docker/nginx.conf` with one change: three lines that add
  `listen 443 ssl` and a self-signed certificate for `localhost` to the
  existing server block. The maps, the `scrubbed` log format and every location
  were as shipped. It served the bundle at `https://localhost` and, as in the
  image, proxied `:3000/api/` to the Server.
- **Bundle:** a dev build (`bun run build --mode development`) pointed at
  `http://127.0.0.1:3000` by P6a's dev-only startup setting. P6b removed that
  setting: the onboarding screen at `/server` now sets the address. So the page at `https://localhost` talked
  cross-origin to the Server **through the shipped nginx**, as the app will
  talk to a deployed Server. This also put every tokened media request in
  nginx's access log.
- **Browser:** headless system Chrome 158 with a throwaway profile,
  `--ignore-certificate-errors` and `--autoplay-policy=no-user-gesture-required`,
  driven over the DevTools protocol by throwaway scripts. Your own Chrome was
  not used.

### Substitutions, and why they are faithful

**"Sound" is the visualizer's analyser reading non-zero data.** Headless Chrome
has no speakers. The `<audio>` is routed through a `MediaElementSource` into an
`AnalyserNode` and on to the output. A cross-origin source without CORS approval
outputs silence, all zeros, and the analyser shows that. A wrapper on
`getByteFrequencyData` recorded its loudest bin. No person listened.

**The Outbox outage was the nginx container stopped.** API requests went to
`127.0.0.1:3000`, so they failed at the socket (`ERR_CONNECTION_REFUSED`), the
`status === null` the Outbox queues on. The page was already loaded, and the
track played from Downloads.

**A scrobble was a seek past half the track.** The player's own `timeupdate`
handler scrobbles from that, the same code path as listening.

**Buttons were pressed with `.click()`**, and the sidebar's menu got a
`pointerdown` first, as in the earlier walks.

**Request headers were read from the DevTools protocol**, including the extra
headers Chrome adds (`Cookie`). That is how `[bearer]` and `[cookie]` below
were told apart.

## Server identity and migration (ticket 01)

- [x] The identity migration applies to an existing database, and `GET
      /api/server` answers with a stable `instanceId`.
      `amaterasu_xo05` was created empty and run by a Server built from
      `b22a9eb~1`, the tree before the migration. That build applied
      migrations up to `20261204114634`, bootstrapped the admin and scanned the
      library. With it, the admin signed in by cookie, scrobbled one play and
      favourited one track. `server_identity` did not exist, and that build
      answered `GET /api/server` with 401.
      Then the current Server started on the same database. It applied
      `20261209131150` (`Database migrations applied`) and logged `Server
      identity loaded instance_id=4f33b235-…`. `server_identity` held **one**
      row with a **64-byte** secret. Tracks (367), the user, the play and the
      favourite were all still there. The cookie session from the old build
      still answered `/api/auth/me` with **200**.
      `GET /api/server` answered
      `{"product":"amaterasu","instanceId":"4f33b235-c080-4b77-af46-b2c2c79893ea","version":"0.1.0"}`,
      unauthenticated. After a Server restart it answered the **same**
      `instanceId`, and a media token minted before the restart still streamed
      (206), so the secret also survived. The Server was restarted twice more
      during the walk, always with that `instanceId`.

## Sign-in, browsing and media (tickets 02 and 03)

- [x] Sign-in, and a reload that keeps the session.
      The form sent `"client":"app"`, and `POST /api/auth/sign-in` answered 200
      with a body of `{ sessionId }`. A 32-character credential was in
      `localStorage` (`amaterasu.session-credential`), and `document.cookie`
      was empty. A `POST /api/auth/media-token` followed at once with the bearer
      header (200). Every API call after that carried `Authorization: Bearer`,
      and **none** carried a cookie: the Server's cookie for `127.0.0.1` is
      cross-site to the page and was never sent. CORS preflights answered 200.
      A hard reload stayed on `/`. `GET /api/auth/me` went out with the bearer
      header and got 200, and a new media token was minted.
- [x] Browsing the library.
      `/albums`, `/artists` and an album page rendered their lists. Each API
      call (`/api/albums`, `/api/artists`, `/api/albums/<id>`,
      `/api/albums/<id>/tracks`, `/api/playlists/recent`, the home rows) got 200
      with the bearer header. No console errors.
- [x] Playback with sound and the visualizer, and seeking.
      *A Mission* (WAV, *The Last Spell*). The `<audio>` had
      `crossOrigin="anonymous"` and a `src` on `127.0.0.1:3000` with a token.
      It played, and the analyser's loudest bin was **255**. The playing row's
      visualizer bars stood at 81%, 56%, 18%, 8% and 8% (8% is their floor).
      Setting `currentTime` to 60 s took it to 63 s three seconds later, still
      playing, with no error. Every stream request was a tokened **206**.
- [x] Covers and lockscreen artwork.
      Every cover request on the home, albums and album pages (8 on the first
      load) had a token and got 200, with no bearer header and no cookie. The
      album cover rendered (1200 px wide). `navigator.mediaSession.metadata`
      was *A Mission* with three artwork entries, each a tokened cover URL. That
      URL fetched with `credentials: 'omit'`, as the OS would, got **200
      image/jpeg**. An Android lockscreen was not observed; that is P6b's.
- [x] A download.
      The track row's Download button turned into "Downloaded". One request,
      `GET /api/tracks/<id>/download?profile=original&token=…`, got 200. OPFS
      held `/downloads/track%3A<id>`, **52,537,076 bytes**.
- [x] A scrobble and a favourite reach the Server.
      The favourite: `PUT /api/tracks/<id>/favorite` with the bearer header got
      204, and `track_favorites` gained *A Mission*. The scrobble: a seek to
      55% sent `POST /api/tracks/<id>/scrobble` with the bearer header, which
      got 204, and `track_plays` gained *A Mission* with a `client_play_id`.
- [x] The Outbox replays with the bearer session.
      *A Mission* played again from `blob:` (the download). nginx was stopped,
      and a probe got `Failed to fetch`. A seek past half sent the scrobble, and
      "Add to favorites" on *Old Woods* sent a PUT. Both carried the bearer
      header and failed with `ERR_CONNECTION_REFUSED`. `outbox` held both: the
      scrobble with its `clientPlayId` and `playedAt` `19:22:26.060Z`, and the
      favourite. nginx started at 19:22:35. With nothing touched, the 30 s timer
      sent both at **19:22:56**, with the bearer header, and both got **204**.
      `outbox` was empty. `track_plays` had the play at `19:22:26.06`, its real
      time, under the same `client_play_id`, and `track_favorites` had *Old
      Woods*.
- [x] An expired token mid-track, forced with a short TTL in a dev build,
      resumes once. **Failed on the first walk, passed after `ba49da3`.**
      See "Expiry mid-track: failed, fixed, re-walked" below.
- [x] Sign-out ends the session, and media URLs stop working.
      Before sign-out, a cover URL, a stream URL and a download URL carrying the
      page's current token all answered 200/206 with no credentials, and the
      bearer credential got 200 on `/api/auth/me`. Signing out through the
      sidebar menu sent `POST /api/auth/sign-out` with the bearer header (200)
      and landed on `/login`. `localStorage` no longer held the credential.
      The same cover, stream and download URLs then answered **401**, and the
      old bearer credential got **401** on `/api/auth/me`.

## nginx (ticket 03)

- [x] The nginx access log shows scrubbed `token` values. (Locally, on the
      shipped config. The real deployment's log is still to check; see below.)
      Over the whole walk the access log had **143** request lines with
      `token=`: 97 streams, 43 covers and 3 downloads. Every one read
      `token=REDACTED`. Two extra `curl` requests checked the edge cases:
      `/api/covers/x.jpg?a=1&token=SECRET1&b=2&token=SECRET2` and
      `/api/tracks/x/stream?token=SECRET3&token=SECRET4&token=SECRET5` were
      logged with every value `REDACTED`. Neither log stream from the container
      held `SECRET` or any real token value, and nginx logged nothing at
      `warn` or above. The Server's own logs held no `token=` either.

## The browser deployment (ticket 02)

- [x] The browser deployment is unchanged: cookie sign-in, same media URLs, no
      media-token request.
      A production build (`bun run build`, no Server address) behind the
      same nginx, so the page and `/api` were both `https://localhost`. A fresh
      Chrome profile. The sign-in request had **no `client` field**. It got 200
      with an **empty body**, and an `HttpOnly`, `SameSite=Lax` `SESSION`
      cookie was stored. `localStorage` held no credential. A reload stayed
      signed in. The `<audio>` played
      `https://localhost/api/tracks/<id>/stream` with no token (206), and the
      analyser's loudest bin was 255. Covers and the media-session artwork were
      `https://localhost/api/covers/<file>` with no token. There were **0**
      media-token requests, **0** URLs with `token=` and **0** bearer headers.
      Every API request but one carried the cookie. The exception was a cover
      fetched for the media-session artwork, and the cookie most likely went
      unseen by the protocol rather than unsent: the same cover with no cookie
      answers 401, and this one got 200.

## Expiry mid-track: failed, fixed, re-walked

### First walk (failed)


Server restarted with `MEDIA_TOKEN_TTL_SECS=30` (it logged `MEDIA_TOKEN_TTL_SECS
shortens media tokens (dev build only) seconds=30`). Album *The Last Spell
(Official Game Soundtrack)*, 19 WAV tracks of 90 to 290 s. Chrome buffered
about the first 48 s and the last 7 s of each track tried, so a seek near the end needs a
new request. Each seek below came 36 s after the track's `src` was set, so the
token in it was dead. The holder had not refreshed yet: with a TTL under two
minutes, its 60 s retry floor comes after expiry.

**While playing (the failure).** Tried four times. Three times the retry worked
except that playback **stayed paused**:

- *Commander's Theme*, seek to 84 s: stream **401**, `POST /api/auth/media-token`
  200, then the same track with the new token, **206**. Six seconds later
  `currentTime` was 84 and the element was **paused**. The bar showed **Play**,
  so `player.isPlaying` was false.
- *In Memoriam*, seek to 75 s: the same, paused at 75 s.
- *Commander's Theme* again from a fresh page load, seek to 89 s, with an event
  trace on the `<audio>`:
  `error` (code 2, network) → **`pause`** (the bar turns to Play) → `abort` →
  `emptied` → `loadstart` with the new token → `loadedmetadata` → `seeked` at
  89 s. No `play` followed.

It looks like the element fires `pause` when it fails, the bar's `onpause` sets
`player.isPlaying = false`, and the retry then restores a paused track. The
position was kept and no track was skipped, but someone listening hears the
music stop and has to press Play. The spec says the track "resumes where it
was", and ticket 04 says "playing or paused as it was".

The fourth try, *Mist*, went differently. The first error on the track got
**no retry**: the player moved straight to the next track, *A Sea Of Laments*.
Its first URL had **no token**, because the holder held only an expired one,
and it got 401. That track then took the retry, loaded with a fresh token at
0 s, and stayed paused. The walk did not find out why *Mist* skipped its retry.
It was seen once in four tries. The URL with no token comes from the 30 s
TTL: with the real 6 h TTL the holder refreshes at half-life.

**While paused (passed, as far as it goes).**

- Paused *In Memoriam* at 3.1 s, waited 75 s, pressed Play: it played on from
  3.1 s. No stream request was needed, because 0–47 s was buffered, so the
  token path did not run. The only request was the holder's scheduled refresh.
- To force the path: paused *In Memoriam* at 3.1 s, waited 36 s, then seeked
  the paused element to 84 s, which is not buffered. That gave a stream 401,
  a mint (200), and a reload with the new token (206). The element stayed
  paused with the position back at **3.1 s**, where it was paused, not the
  84 s seek target. Pressing Play played on from 3.1 s. No toast and no skip.

Not fixed, as instructed. The box stayed open until the playing case resumed
playing.

### Causes

1. **The failure's own `pause`.** Chrome fires `pause` right after `error`. The
   bar mirrors it into `player.isPlaying` while the fresh token is minted, so
   the retry reloaded a track the player now thought paused.
2. **The retry was spent per track for good.** *Mist* had started while the
   holder held only an expired token, so its first URL had no token, got 401
   and spent the one retry at once (that reload played, after a press of
   Play). Its later expiry then found the retry gone, and the player skipped.
   *A Sea Of Laments* then started on a URL with no token in the same way.

### Fix (`ba49da3`)

`onPlaybackError()` reads whether the track was playing when the error
arrived, before the element's `pause` lands, and a retried track goes on as it
was; a playing track whose retry gets no token now skips rather than being
ignored. The retry is re-armed once the track plays (`playing`), so each good
load of a track earns one retry: a track can no longer spend its retry on a
stale start. A retry whose reload fails at once still skips. Three new cases
in `player-playback-error.test.ts` reproduce both causes and failed before the
fix.

### Re-walk, 2026-12-09

Same setup as above: a dev Server with `MEDIA_TOKEN_TTL_SECS=30` (logged), the
shipped nginx with the three TLS lines in Docker, a dev bundle at
`https://localhost`, headless Chrome with a throwaway profile. This time
`LIBRARY_PATH` was only *The Last Spell Soundtrack* (27 tracks), a throwaway
database `amaterasu_fix04` and admin `fix04@test.local`. Seeks went through the
bar's seek slider, as a listener's do.

- **While playing: passed, 3 of 3.** *Commander's Theme (Trailer Version)*,
  playing, seek 36 s after its `src` was set to an unbuffered 57–62 s: stream
  **401**, mint 200, the same track with the new token **206**. Trace:
  `error` → `pause` → `abort` → `emptied` → `play` → `loadstart` →
  `loadedmetadata` at 62 s → `seeked` → **`playing`** at 62 s. Eight seconds
  later the element was playing at 70 s and the bar showed **Pause**. No toast,
  no skip.
- **A track started on a stale holder (the *Mist* case): passed.** Started
  *Commander's Theme* 36 s after sign-in, when the holder held only an expired
  token. Its first URL had **no token** and got 401; the retry loaded it with a
  fresh token and it **played** from 0 s. 40 s later, a seek to 62 s got 401,
  a **second** retry (mint, 206), and it played on from 62 s, same track.
  The same script against a bundle built from `839826d` (before the fix)
  reproduced both causes: the start stayed paused at 0 s, and after pressing
  Play the later seek got no retry and the player **skipped** to *Sanctus
  Overdrive*, whose first URL had no token and which then stayed paused.
- **While paused: still passes.** *Sanctus Overdrive* paused at 3.2 s, 36 s
  wait, Play: played on from 3.2 s (buffered, no request). Paused again,
  36 s wait, seek of the paused element to 100 s: stream 401, mint, 206; the
  element stayed **paused** at 100 s with the bar on Play, no toast. Play then
  played on from 100 s.

Everything was removed afterwards: the Server, the nginx container, Chrome and
its profile, both bundles, the throwaway database, and the dev Postgres
container was stopped again.

## Still to repeat against the deployed Server (Nilo)

Closed by Nilo on 2026-12-14.

The local walk cannot stand in for these:

1. **The migration on the production database.** Back it up first. Deploy, and
   check that the log says `Database migrations applied` and `Server identity
   loaded instance_id=…`, that `server_identity` has one row, and that existing
   accounts, plays and favourites are intact. Then check that `GET /api/server`
   answers the same `instanceId` after a restart and after a redeploy.
2. **The nginx access log on the real deployment.** After some cross-origin
   playback against it, `docker logs <amaterasu container> 2>&1 | grep -o
   'token=[^& "]*' | sort | uniq -c` should show only `token=REDACTED`. If a
   proxy such as Caddy sits in front of the image, check its access log too:
   the scrub is in the image's nginx only. The error log is not scrubbed, which
   was accepted (`infra/docker/nginx.conf`).
3. **Cross-origin against the deployed Server.** Build the bundle, serve it
   at `https://localhost` exactly (no port: that is the origin CORS always
   allows), enter `https://<deployed server>` at `/server`, and walk sign-in, reload, browsing, playback and seeking, covers and
   artwork, a download, a scrobble and a favourite, Outbox replay, and
   sign-out. The deployed Server must be on `https`. An `https` page may call
   loopback over `http`, as this walk did, but not a remote host.
4. **Playback heard by a person**, against either Server. The analyser shows a
   signal reaches the output, but nobody heard it.
5. **The browser deployment on the deployed Server**: sign in by cookie and
   play, and check that nothing mints a media token.

The expiry box cannot be walked against production: a release build ignores
`MEDIA_TOKEN_TTL_SECS`, so it stays a local, dev-build check.

## Nothing left behind

The Server, the nginx container, Chrome and its profile, both bundles, the
throwaway database and its admin were removed, and the dev Postgres container
was stopped again. `apps/web/build` does not exist.
