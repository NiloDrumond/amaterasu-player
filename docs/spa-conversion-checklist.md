# SPA Conversion Verification Checklist

P1's acceptance test. Walk every row before merging. A *cold load* means
pasting the URL into a fresh tab, not navigating to it — that is what
exercises the `index.html` fallback.

## Already verified automatically

These were checked by machine during implementation and do not need a manual
pass. Everything else below does.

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
- Signed out, `/`, `/albums` and `/admin` each redirect to
  `/login?redirectTo=<that path>`, and `/login` itself returns 200.
- `safeRedirect` rejects every off-site input it was tested with, including
  `//evil.example`, `https://evil.example/phish`, `/\evil.example`,
  `/\/evil.example` and tab/CR/LF variants, while preserving a legitimate
  path's query string and fragment.
- The frontend suite is 10 files / 63 tests green, with `svelte-check` at 0
  errors and 0 warnings and lint clean.

An unknown path is the one place the container and the dev preview differ:
nginx's `try_files` returns 200 and the SPA shell, and the client router renders
its own 404, whereas `vite preview` knows the route manifest and returns a 404
itself. Both are correct; don't read the 200 as a misconfiguration.

## Routes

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

Every row still needs a signed-in pass. The automated checks above confirm each
route *resolves* and its guard fires, but not that it renders its data — that
needs credentials, so it is the one thing only you can do.

## Flows

- [ ] Signed out, visiting `/albums` redirects to `/login?redirectTo=/albums`.
- [ ] Login with a wrong password shows the error without navigating.
- [ ] Login with the right password lands on `redirectTo`.
- [ ] `/login?redirectTo=//evil.example` then signing in lands on `/`.
- [ ] Visiting `/login` while signed in redirects to `/`.
- [ ] A non-admin visiting `/admin` gets 403.
- [ ] Logout returns to `/login`.
- [ ] **A 429 does not log you out.** Trip the rate limiter by reloading hard
      and repeatedly; confirm the app shows an error rather than bouncing to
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

## Container

- [ ] Two processes, no `bun`.
- [ ] `/health` returns success.
- [ ] A deep link returns 200 and renders the route.
- [ ] `/api/auth/me` returns 401, not 404.
