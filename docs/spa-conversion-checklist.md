# SPA Conversion Verification Checklist

P1's acceptance test. A *cold load* means pasting the URL into a fresh tab, not
navigating to it — that is what exercises the `index.html` fallback.

## Browser walkthrough: done 2026-10-17

Walked in Chrome (Claude in Chrome) against the shipped configuration, not a dev
server:

- Image `amaterasu-p1-verify:latest`, built from the working tree at `40112cf`.
- Run as compose project `amaverify` on `http://localhost:4599`, with its own
  postgres and `/home/nilo/Music` mounted read-only. The initial scan produced
  **378 tracks, 12 albums, 18 artists**.
- Signed in as the admin bootstrapped from `apps/server/.env`. A second,
  non-admin account (`listener@test.local`) was created through the admin UI
  for the 403 row.
- Every route in the table below was reached by loading its URL directly — a
  fresh document load — so the Cold load column and the Data/Renders columns
  were established by the same visit.

Two rows needed a human. Audio being **audible** was confirmed by Nilo on
2026-10-17. Whether the OS **media notification** draws the artwork is out of
scope: this machine has no OS media-notification integration set up, so there is
nothing to look at. See the Flows section.

## Already verified automatically

These were checked by machine during implementation.

- The static bundle builds to `apps/web/build/` as `_app/`, `index.html` and
  `robots.txt`, with no `index.js` server entry.
- Cold deep links return the SPA shell rather than a 404, verified against the
  real nginx config in a running container: `/`, `/login`, `/albums`,
  `/albums/<id>`, `/artists/<id>`, `/admin/tracks/deleted` and `/search` all
  return 200 `text/html`.
- `/api/auth/me` returns 401, not 404, so the static root does not shadow the
  API. `/health` returns 200 through nginx.
- Hashed assets under `/_app/` serve correctly, so nginx can read `/app/web`.
- The container runs two processes, `amaterasu-server` and `nginx`. `bun` is not
  installed in the runtime image at all.
- The guard logic builds the right redirect target. Originally checked with
  `curl` while the app was still server-rendered, which was *not* a check of the
  shipped configuration. **It has now been confirmed in the browser** — see the
  first flow row.
- `safeRedirect` rejects every off-site input it was tested with, including
  `//evil.example`, `https://evil.example/phish`, `/\evil.example`,
  `/\/evil.example` and tab/CR/LF variants, while preserving a legitimate
  path's query string and fragment. **Also confirmed end-to-end in the browser**
  — see the `//evil.example` flow row.
- The frontend suite is 10 files / 66 tests green, with `svelte-check` at 0
  errors and 0 warnings and lint clean.

An unknown path is the one place the container and the dev preview differ:
nginx's `try_files` returns 200 and the SPA shell, whereas `vite preview` knows
the route manifest and returns a 404 itself. **Resolved:** `/this-route-does-not-exist`
returns the shell and the app then renders its own `404 Not Found` page. Either
status is correct at the HTTP level; don't read the 200 as a misconfiguration.

## Routes

Columns: **Data** — the load returned what the page needs. **Renders** — the
page draws without an error or an empty state. **Pagination/sort** — the
controls change the result set and survive a reload. **Covers** — cover art
images load. **Cold load** — pasting the URL into a fresh tab renders that
route.

| Route | Data | Renders | Pagination/sort | Covers | Cold load |
|---|---|---|---|---|---|
| `/` | ok | ok | n/a | ok (8/8) | ok |
| `/login` | n/a | ok | n/a | n/a | ok |
| `/albums` | ok (12) | ok | ok | ok | ok |
| `/albums/<id>` | ok (26 tracks) | ok | n/a | ok | ok |
| `/artists` | ok (18) | ok | ok¹ | n/a | ok |
| `/artists/<id>` | ok (27 rows) | ok | n/a | ok (27/27) | ok |
| `/collections` | ok | ok | not exercised² | n/a | ok |
| `/collections/<id>` | ok (7 albums) | ok | n/a | ok (7/8) | ok |
| `/playlists` | ok (1) | ok | not exercised² | n/a | ok |
| `/playlists/<id>` | ok | ok | n/a | n/a | ok |
| `/tags` | ok | ok (empty state) | n/a | n/a | ok |
| `/tracks` | ok (50) | ok | ok | ok (39/50)³ | ok |
| `/tracks?f=…` (favorites) | ok (1) | ok | n/a | n/a | ok⁴ |
| `/search` | n/a | ok | n/a | n/a | ok |
| `/admin` | ok | ok | n/a | n/a | ok |
| `/admin/albums` | ok (12) | ok | sort inert⁵ | ok | ok |
| `/admin/albums/<id>` | ok (26) | ok | n/a | ok | ok |
| `/admin/artists` | ok (18) | ok | sort inert⁵ | n/a | ok |
| `/admin/artists/<id>` | ok (27) | ok | n/a | ok (27/27) | ok |
| `/admin/review` | ok | ok | n/a | ok (8/8) | ok |
| `/admin/tracks` | ok (50) | ok | sort inert⁵ | ³ | ok |
| `/admin/tracks/<id>` | ok | ok | n/a | n/a | ok |
| `/admin/tracks/deleted` | ok | ok (empty state) | n/a | n/a | ok |
| `/admin/users` | ok (2) | ok | not exercised² | n/a | ok |

1. Clicking `NAME` puts `?sort=name&dir=asc` in the URL and it survives a
   reload. The visible order does not change because the default order is
   already alphabetical.
2. Card list, or a table with too few rows for a sort to prove anything.
3. Covers come from `album.coverUrl`, and the default track order puts the one
   album with no art (`祇：Path of the Goddess Soundtrack`, `coverUrl: null`)
   first — so the first page of `/tracks` and `/admin/tracks` legitimately shows
   placeholders. After sorting by title, 39 of 50 covers load. 10 of the 12
   albums have art.
4. `/tracks?f=favorites`, as earlier drafts of this checklist wrote it, is **not
   a valid URL** — `f` carries a base64url-encoded filter tree, and the app
   correctly reports `invalid filter encoding` for the literal string
   `favorites`. The row above was walked with the real URL from the sidebar's
   Favorites link.
5. Pre-existing and unrelated to P1: the admin list loads read only `limit` and
   `offset` (`extractPaginationFromUrl`), never a sort param, so the header
   buttons do not sort. The converted load is byte-identical to the pre-P1
   `+page.server.ts` apart from `PageServerLoad` → `PageLoad`.

`/search` and `/admin` had no server load before the conversion, so they are
unaffected. They are listed to prove it.

## Flows

- [x] Signed out, visiting `/albums` redirects to `/login?redirectTo=/albums`.
- [x] Login with a wrong password shows the error (`Wrong email or password`)
      without navigating — the URL stays on `/login?redirectTo=/albums`. This is
      also the `api()` empty-error fix proving itself.
- [x] Login with the right password lands on `redirectTo` (`/albums`).
- [x] `/login?redirectTo=//evil.example` then signing in lands on `/`, still on
      `localhost:4599`.
- [x] Visiting `/login` while signed in redirects to `/`.
- [x] A non-admin visiting `/admin` gets `403 Admin only`.
- [x] Logout returns to `/login`.
- [x] **A 429 does not log you out.** With the limiter drained, reloading
      `/albums` stays on `/albums` and renders `429 Too Many Requests`. No
      bounce to `/login`.
- [x] **Known gap, admin area only:** reproduced. With the guard's own request
      confirmed at 429 immediately beforehand, reloading `/admin` left the admin
      *off* `/admin`, landing on `/` showing 429 — whereas `/albums` under the
      same conditions stays put. The cause is in
      `(protected)/admin/+layout.ts`: `if (errorMessage) redirect(303, '/login?…')`
      on *any* `getCurrentUser` error, where the sibling `(protected)/+layout.ts`
      correctly redirects only on `status === 401`. It does not land on `/login`
      because the session is still valid, so the login page sends you home.
      Note it is **timing-dependent** — it only fires when the guard's own
      request is the one that gets rate-limited; several attempts loaded
      `/admin` normally. Does not block the merge; tracked as a follow-up.
- [x] Playback: a track streams (`/api/tracks/<id>/stream`, `readyState` 4,
      `currentTime` advanced 3.97→7.97 over four seconds) and the visualizer
      animates — the bar heights change between samples, so the analyser graph
      survived the `streamUrl` change. Playback also survives client-side
      navigation and Back within the same document. **Sound is audible** —
      confirmed by Nilo on 2026-10-17.
- [-] The Media Session notification shows artwork. **Not applicable on this
      machine**, which has no OS media-notification integration configured, so
      the notification itself cannot be observed. What *can* be checked is
      green: `navigator.mediaSession.metadata` is populated (title `Souls`,
      **3 artwork entries**) on `http://localhost`, which is a secure context.
      Worth a look on a machine that does show media notifications, but it is
      not a P1 concern — the conversion does not touch this code path.
- [x] Browser Back and Forward across several routes behave as before:
      `/tags` → back → `/artists` (18 rows) → back → `/albums` (12 rows) →
      forward → `/artists`, each re-rendering its data.
- [x] A hard reload mid-session restores the same route — including deep links
      with state, e.g. `/tracks?sort=title&dir=asc&offset=50` came back with the
      same 50 rows.
- [x] The boot placeholder appears and then disappears. The served shell
      contains `<div id="boot">Loading…</div>`, and `document.getElementById('boot')`
      is null after mount on every route checked, including the 404 and 429
      error pages.

Every row is settled. `[-]` above marks the one row that cannot be observed on
this machine rather than one that failed.

## Container (spot-check)

Re-verified 2026-10-17 against the freshly built `amaterasu-p1-verify:latest`.

- [x] Two processes, no `bun`. `/proc` shows PID 1 `entrypoint.sh`, PID 7
      `amaterasu-serve[r]`, PID 8 `nginx` plus workers; `command -v bun` finds
      nothing.
- [x] `/health` returns 200 `text/plain`.
- [x] A deep link returns 200 and the SPA shell (`/albums` → 200 `text/html`),
      and it now also *renders* — see the Routes table.
- [x] `/api/auth/me` returns 401 `application/json`, not 404.

## Defects found during the walkthrough (both pre-existing, neither blocks P1)

1. **The Year filter throws.** On `/albums` (and any int-range filter), entering
   a Min year and clicking Add does nothing; the console shows
   `TypeError: e(...).trim is not a function`. Cause:
   `apps/web/src/lib/components/filters/filter-add-popover.svelte` declares
   `let minValue = $state('')` / `maxValue` and binds them to
   `<Input type="number">`, so Svelte coerces them to numbers, and
   `commitRange()`'s `minValue.trim()` blows up on a number. Not touched by P1
   (`git log 5af9867..40112cf` on that file is empty). The server side is fine —
   posting the same filter to `/api/collections` works and the saved collection
   filters correctly to 7 albums.
2. **Admin list sort headers are inert**, as described in footnote 5 above.

## Test data left behind in the throwaway DB

The `amaverify` stack holds a non-admin user `listener@test.local`, a playlist
`P1 Verification Playlist`, a collection `P1 Verification Collection` and one
favorited track. None of it touches your own data; tear the whole thing down
with:

```
docker compose -p amaverify -f /tmp/claude-1000/-home-nilo-dev-amaterasu-player/9474c7ff-6c97-4a93-a5b6-8f17bd482af3/scratchpad/verify-compose.yml down -v
```
