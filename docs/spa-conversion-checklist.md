# SPA Conversion Verification Checklist

P1's acceptance test. Walk every row before merging. A *cold load* means
pasting the URL into a fresh tab, not navigating to it — that is what
exercises the `index.html` fallback.

## Already verified automatically

These were checked by machine during implementation, so they do not need a
manual pass unless a bullet says otherwise — one of them records a check that
only held before the app became client-rendered, and still needs confirming in
a browser. Everything else below needs a manual pass.

- The static bundle builds to `apps/web/build/` as `_app/`, `index.html` and
  `robots.txt`, with no `index.js` server entry.
- Cold deep links return the SPA shell rather than a 404, verified against the
  real nginx config in a running container: `/`, `/login`, `/albums`,
  `/albums/<id>`, `/artists/<id>`, `/admin/tracks/deleted`,
  `/tracks?f=favorites` and `/search` all return 200 `text/html`.
- `/api/auth/me` returns 401, not 404, so the static root does not shadow the
  API. `/health` returns 200 through nginx.
- Hashed assets under `/_app/` serve correctly, so nginx can read `/app/web`.
- The container runs two processes, `amaterasu-server` and `nginx`. `bun` is not
  installed in the runtime image at all.
- The guard logic builds the right redirect target. Checked at the commit where
  the guards became universal loads, while the app was still server-rendered:
  signed out, `/`, `/albums`, `/admin`, `/artists`, `/collections`,
  `/playlists`, `/tags`, `/tracks`, `/admin/users` and `/search` each returned
  HTTP 303 with `location: /login?redirectTo=<that path>`, and `/login`
  returned 200. **This is not a check of the shipped configuration.** The app
  now renders client-side, so the same redirect happens in the browser and
  cannot be seen with `curl` — nginx serves the same shell for every path.
  Confirming it in a browser is the first flow row below, and it has not been
  done.
- `safeRedirect` rejects every off-site input it was tested with, including
  `//evil.example`, `https://evil.example/phish`, `/\evil.example`,
  `/\/evil.example` and tab/CR/LF variants, while preserving a legitimate
  path's query string and fragment.
- The frontend suite is 10 files / 63 tests green, with `svelte-check` at 0
  errors and 0 warnings and lint clean.

An unknown path is the one place the container and the dev preview differ:
nginx's `try_files` returns 200 and the SPA shell, whereas `vite preview` knows
the route manifest and returns a 404 itself. The shell is then *expected* to
render the app's own 404 page — that part is unverified, so confirm it while you
walk the routes. Either status is correct at the HTTP level; don't read the 200
as a misconfiguration.

## Routes

Columns: **Data** — the load returned what the page needs. **Renders** — the
page draws without an error or an empty state. **Pagination/sort** — the
controls change the result set and survive a reload. **Covers** — cover art
images load. **Cold load** — pasting the URL into a fresh tab renders that
route. Mark each cell `ok`, or write what went wrong.

| Route | Data | Renders | Pagination/sort | Covers | Cold load |
|---|---|---|---|---|---|
| `/` | | | n/a | | |
| `/login` | n/a | | n/a | n/a | |
| `/albums` | | | | | |
| `/albums/<id>` | | | n/a | | |
| `/artists` | | | | n/a | |
| `/artists/<id>` | | | n/a | | |
| `/collections` | | | | n/a | |
| `/collections/<id>` | | | n/a | | |
| `/playlists` | | | | | |
| `/playlists/<id>` | | | n/a | | |
| `/tags` | | | | n/a | |
| `/tracks` | | | | | |
| `/tracks?f=favorites` | | | | | |
| `/search` | | | n/a | | |
| `/admin` | | | n/a | n/a | |
| `/admin/albums` | | | | | |
| `/admin/albums/<id>` | | | n/a | | |
| `/admin/artists` | | | | n/a | |
| `/admin/artists/<id>` | | | n/a | | |
| `/admin/review` | | | n/a | | |
| `/admin/tracks` | | | | | |
| `/admin/tracks/<id>` | | | n/a | | |
| `/admin/tracks/deleted` | | | | n/a | |
| `/admin/users` | | | | n/a | |

`/search` and `/admin` had no server load before the conversion, so they
should be entirely unaffected. They are listed to prove it.

Every row still needs a signed-in pass. All the automated checks establish for
these routes is that the container serves the SPA shell for a cold deep link to
each of them. Whether the client router then resolves the route, whether its
guard fires, and whether it renders its data are all unverified — they need a
browser and credentials, so they are the thing only you can do.

## Flows

- [ ] Signed out, visiting `/albums` redirects to `/login?redirectTo=/albums`.
- [ ] Login with a wrong password shows the error without navigating.
- [ ] Login with the right password lands on `redirectTo`.
- [ ] `/login?redirectTo=//evil.example` then signing in lands on `/`.
- [ ] Visiting `/login` while signed in redirects to `/`.
- [ ] A non-admin visiting `/admin` gets 403 (needs a non-admin account).
- [ ] Logout returns to `/login`.
- [ ] **A 429 does not log you out.** Do this on a non-admin route such as
      `/albums`; the admin area has a known gap, covered by the next row. Trip
      the rate limiter by reloading hard and repeatedly; confirm the app shows an error rather than bouncing to
      `/login`. This is the regression that stays invisible until it happens
      to a real user.
- [ ] **Known gap, admin area only:** `(protected)/admin/+layout.ts` redirects to
      `/login` on *any* `getCurrentUser` error, not just a genuine 401, so a
      transient 429 or 5xx *does* log an admin out of `/admin`. This predates P1
      — the conversion copied the body verbatim, as the plan required — and the
      client-side conversion widens it, because `api()` now returns
      `{ error: 'Network error', status: null }` on an aborted or offline request
      where before that branch was only reachable from the server's localhost hop.
      Expect this to fail; it needs its own fix after P1. The sibling guard at
      `(protected)/+layout.ts` handles it correctly and is what the row above tests.
      To see it: load `/admin` while the API is returning 429 or is stopped.
      Record the result and tick the box either way — this one does **not**
      block the merge, it is tracked as a follow-up fix.
- [ ] Playback: a track streams, and the visualizer animates. The visualizer
      is the tell that the analyser graph survived the `streamUrl` change,
      since `attachAudio()` routes all output through it.
- [ ] The Media Session notification shows artwork. Chrome gates
      `navigator.mediaSession` on a secure context, so test over HTTPS or add
      the origin to `chrome://flags/#unsafely-treat-insecure-origin-as-secure`.
- [ ] Browser Back and Forward across several routes behave as before.
- [ ] A hard reload mid-session restores the same route.
- [ ] The boot placeholder appears and then disappears; no `#boot` element
      remains in the DOM.

## Container (spot-check)

All four were verified automatically against a built image; re-run them only if
you change the Dockerfile, the nginx config or the entrypoint.

- [ ] Two processes, no `bun`.
- [ ] `/health` returns success.
- [ ] A deep link returns 200 and the SPA shell. (That it then *renders* the
      route is a browser check — see the Routes table's Cold load column.)
- [ ] `/api/auth/me` returns 401, not 404.
