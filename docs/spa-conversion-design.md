# SPA Conversion Design

Sub-project **P1** of the Android app work described in
`docs/android-app-design.md`.

## Context

The frontend is a server-rendered SvelteKit app. Every screen's data arrives
through a `+page.server.ts` load running in a Bun process, which fetches the
Rust API over localhost and renders HTML. The production container runs three
processes behind nginx: the Rust server, the Bun SvelteKit server, and nginx
itself.

A packaged Android app has no server to render against. The WebView loads
static assets from the APK and talks to a remote Rust server over the network,
so the rendering model has to change before P4, P5 or P6 can exist. That is the
dependency that makes this sub-project mandatory rather than merely tidy.

It also pays for itself on the web. The most fragile piece of the current
deployment is `apps/web/src/hooks.server.ts`, a cookie-forwarding workaround
whose own comments explain that SvelteKit strips `Secure` cookies from
server-side fetches to non-HTTPS targets, that the request URL must stay
unchanged or login stops establishing a session, and that `X-Forwarded-For`
must be re-attached or the API's per-IP rate limiter buckets every user
together. All three exist only to serve SSR fetches. With no server render,
the file is deleted outright.

### Intent

Convert the frontend to a static single-page app that can be served from a
directory, with no Node or Bun process in production, and which can be pointed
at an arbitrary API origin rather than assuming same-origin.

Success means: every one of the 23 routes behaves as it does today, the
container runs two processes instead of three, and the seam a packaged app
needs — "which server am I talking to" — exists and is exercised, even though
P1 itself leaves it set to same-origin.

**P1 ships alone.** No feature work rides along. Its risk is simultaneous
regression across every route, and a diff that mixes conversion with features
cannot be reviewed for that.

**The loads convert before the render mode flips.** Universal loads work under
SSR — they run on the server for the initial render and on the client
thereafter — so every load can be converted while the app still renders
server-side, leaving it working throughout. `ssr = false` does not work that
way: it stops server loads running during render and has their data fetched
from `__data.json` endpoints a static build does not serve, so flipping first
would leave every page dataless. `hooks.server.ts` therefore survives until
the flip, because its cookie forwarding still serves the universal loads'
server-side fetches during the transition.

## What the exploration found

Three findings change the plan recorded in `docs/android-app-design.md`, which
described this sub-project as "each of the 21 `+page.server.ts` files becomes
`+page.ts`".

**Login is a form action, not a load.** `(auth)/login/+page.server.ts` exports
`actions`, not `load`, and `login-form.svelte` posts to it with `use:enhance`.
Form actions require a server; `adapter-static` cannot host them. So it is 20
loads that convert mechanically, plus one form action that has to be rewritten
as a client-side submit. Progressive enhancement is lost, which costs nothing
in an app that is JavaScript-only by then anyway.

**The server embeds root-relative URLs in its response payloads.**
`apps/server/src/dto/response/album_response.rs:56` and its siblings emit
`cover_url: "/api/covers/{path}"`, and `player.svelte.ts:68` builds `streamUrl`
as `/api/tracks/{id}/stream`. Making the API base URL configurable at the
`api()` helper does not touch either: a root-relative URL in an `<img src>`
resolves against the *app* origin, not the API's. There are 36 such references
across 15 files, but only 16 are resolution points: 14 `<img src>` bindings,
the Media Session artwork at `media-session.svelte.ts:93`, and `streamUrl`.
The rest are prop declarations, destructuring and pass-throughs that carry the
value without consuming it. They are harmless while the base is same-origin
and break every cover and every stream the moment it is not.

One `<img>` must be left alone: `mb-suggestion-list.svelte:74` renders
external MusicBrainz Cover Art Archive URLs, already absolute. That is the
concrete reason `mediaUrl()` has to pass an absolute URL through untouched
rather than prefixing blindly.

**The conversion is otherwise unusually clean.** There are no `+server.ts`
endpoints, no existing universal loads, and almost all API traffic funnels
through a single `api()` helper in `lib/services/api.ts` — one chokepoint for
the base URL, already under test. Four sites bypass it, all correct today and
three of them predating P1: `(auth)/+layout.ts:5` (`fetch('/api/auth/me')`),
`(protected)/playlists/+page.svelte:38` (`/api/playlists`),
`lib/services/admin-service.ts:180` (a multipart cover upload), and
`lib/services/logger.ts:22,78` plus its `sendBeacon` (`/api/client-logs`,
deliberately raw so error reporting cannot loop). A later sub-project that
wires an auth header into `api()` must handle these explicitly or it will
silently miss them. `extractPaginationFromUrl` and `extractSortFromUrl`
read only `url.searchParams`, so they behave identically in a universal load.
And `hooks.client.ts` already registers a `handleError` that reports through
`logger.captureError`, so deleting the server hook's error-forwarding half
loses nothing rather than needing a replacement.

## Decisions

### The three guards become three universal layout loads

`(protected)/+layout.server.ts`, `(auth)/+layout.server.ts` and
`(protected)/admin/+layout.server.ts` become `+layout.ts` with their bodies
unchanged.

Two alternatives were considered and rejected. A session store booted once at
the root would make navigation marginally cheaper, but it invents a "not yet
known" state that every guard must handle and decouples `data.user` from the
layout that consumes it, forcing that layout to tolerate a null user — churn
in the riskiest part of the conversion, for a latency win SvelteKit's
layout-load caching already provides. A single root guard branching on
`route.id` would mean fewer files but would collapse three distinct policies
(authenticated, anonymous-only, admin-only) into one conditional and couple the
root layout to the route-group structure.

Mirroring the existing three keeps the diff mechanical and reviewable, which is
what a 21-route conversion needs. It also preserves two behaviours by doing
nothing to them:

- The deliberate 401-versus-everything-else distinction in
  `(protected)/+layout.server.ts`. Only a genuine 401 redirects to `/login`; a
  transient 429 from the rate limiter or a 5xx raises an error instead, because
  a momentary blip must not log the user out. This is the behaviour most likely
  to regress silently and the least pleasant to discover in production.
- `initUserPreferences(data.user.preferences)` at `(protected)/+layout.svelte:21`,
  which is synchronous and explicitly non-reactive
  (`svelte-ignore state_referenced_locally`). SvelteKit does not render a layout
  until its load resolves, so the guarantee this line depends on survives the
  move from server load to universal load.

P5's offline auth then has one file to change.

### The API base is a runtime value, not a build-time environment variable

`docs/android-app-design.md` says "the API base URL becomes configurable". The
obvious reading is a `PUBLIC_API_BASE_URL` build-time variable via
`$env/static/public`. That is the wrong shape.

The web deployment is always same-origin, so the variable would never be set
there. The only consumer of a non-empty base is the packaged app, where the
value is whatever server address the user types into a settings screen — known
at runtime, not at build time. A build-time variable would therefore be unset
in the one place it exists for, and P6 would have to replace it.

So `lib/config.ts` holds a module-level base defaulting to `''` (same origin)
with a setter. P1 establishes and exercises the seam; P6 wires the setter to
persisted user input. No environment variable is introduced.

### Media URLs resolve on the client, and the server stays origin-relative

The 36 `coverUrl` references and `streamUrl` go through a `mediaUrl()` helper
from the same `lib/config.ts`.

The alternative — giving the Rust server a configured public base URL and
having the DTOs emit absolute URLs — was rejected because the server is
legitimately reachable at more than one address. The same instance answers on a
LAN IP during development and on a domain through a TLS-terminating proxy in
production, and `request_is_secure` in `auth_handlers.rs` already treats that
as normal. A server that hardcodes its own public address into response bodies
breaks whichever address it was not configured for. Origin-relative paths are
correct; resolving them is the client's job, because only the client knows
which origin it asked.

### CORS and crossorigin are explicitly P6's problem

With the base empty, nothing is cross-origin in P1, so the trap recorded under
*P5* in `docs/android-app-design.md` — a `MediaElementSource` built from a
cross-origin media element without CORS approval outputs **silence**, with no
error — cannot bite here. It will bite the first time the base is non-empty,
which is P6.

Recording it here so P6 inherits it rather than rediscovering it: the stream
endpoint must send `Access-Control-Allow-Origin` and the `<audio>` element must
carry `crossorigin="anonymous"`. The failure mode is total loss of playback
audio, not a broken visualizer, because `attachAudio()` routes all output
through the analyser graph.

### Verification is a per-route checklist, not a new test stack

This is not meaningfully unit-testable: the behaviour at risk is "every route
still loads its data and renders", which is integration behaviour across 23
routes. Playwright would give a real safety net and will be worth adding before
P4, but introducing a browser test stack inside the sub-project whose
correctness depends on it means betting P1 on infrastructure that does not yet
exist. The checklist is the test for P1; Playwright is a follow-up.

## Architecture

### New

| File | Purpose |
|---|---|
| `src/routes/+layout.ts` | `ssr = false`, `prerender = false` |
| `src/lib/config.ts` | API base (runtime, default `''`), `setApiBase()`, `mediaUrl()` |
| `src/lib/config.test.ts` | `mediaUrl()` behaviour: empty base, non-empty base, already-absolute input |
| `src/lib/services/auth-redirect.ts` | `safeRedirect()`, extracted from the login action being deleted so the sanitization has a tested home |
| `src/lib/services/auth-redirect.test.ts` | Same-site path allowed; absolute and protocol-relative rejected |
| `docs/spa-conversion-checklist.md` | The per-route verification checklist |

### Renamed, bodies unchanged

- 20 `+page.server.ts` → `+page.ts`, `PageServerLoad` → `PageLoad`. Eleven
  under `(protected)` (home, albums, albums/[id], artists, artists/[id],
  collections, collections/[id], playlists, playlists/[id], tags, tracks) and
  nine under `(protected)/admin` (albums, albums/[id], artists, artists/[id],
  review, tracks, tracks/[id], tracks/deleted, users).
- 3 `+layout.server.ts` → `+layout.ts`, `LayoutServerLoad` → `LayoutLoad`.

### Modified

| File | Change |
|---|---|
| `svelte.config.js` | `adapter-static` with `fallback: 'index.html'`; drop `csrf.trustedOrigins` (server-only, meaningless with no server) |
| `src/lib/services/api.ts` | Prefix the configured base onto the request URL |
| `src/lib/services/api.test.ts` | Cover base-URL prefixing |
| `src/lib/player/player.svelte.ts` | `streamUrl` through `mediaUrl()` |
| `src/app.html` | Minimal inline shell inside the body container, replaced on hydration |
| `(auth)/login/login-form.svelte` | Drop `use:enhance` for an `onsubmit` calling `signIn()`, keeping the existing `redirectTo` sanitization |
| 12 files, 14 `<img src>` bindings | Cover URLs through `mediaUrl()` |
| `src/lib/player/media-session.svelte.ts:93` | Artwork URL through `mediaUrl()` |
| `Dockerfile` | Drop the `bun` binary copy, the `bunx` symlink and `ENV ORIGIN`; `/app/build` is now static assets |
| `infra/docker/nginx.conf` | `location /` serves `root /app/web` with `try_files $uri $uri/ /index.html`; drop `upstream web`, the `$connection_upgrade` map and the SSR-motivated `proxy_buffer_size` bump |
| `infra/docker/entrypoint.sh` | Drop the Bun process; `wait -n` on two PIDs |
| `docs/android-app-design.md` | Correct the P1 section against the three exploration findings |

### Deleted

| File | Why |
|---|---|
| `src/hooks.server.ts` | Cookie forwarding and `X-Forwarded-*` propagation serve SSR fetches only; the `handleError` half is already duplicated by `hooks.client.ts` |
| `(auth)/login/+page.server.ts` | Form actions need a server |

### Cold start

With `ssr = false` the browser receives the fallback `index.html` and paints
nothing until the root layout and the `(protected)` guard resolve
`/api/auth/me`. `app.html` therefore carries a minimal inline shell — a
centred placeholder, no sidebar, no player — which hydration replaces. The
point is to avoid a blank white screen on a cold launch on a phone, not to
mimic the final layout.

## Testing

**Unit (vitest, existing `environment: 'node'`).**

- `mediaUrl()` with an empty base returns the path unchanged; with a non-empty
  base prefixes it; leaves an already-absolute URL alone.
- `api()` prefixes the configured base; defaults to same-origin.

**Per-route checklist**, committed as `docs/spa-conversion-checklist.md` and
walked before merge. 23 routes: 20 whose loads convert, plus
`(protected)/admin` and `(protected)/search`, which have no server load today
and should be unaffected, plus `login`.

Each route: loads its data, renders, pagination and sort round-trip through
`searchParams`, covers display, and deep-linking to the URL directly works
(this is what the `index.html` fallback exists for, and the most likely thing
to be broken by a misconfigured nginx).

Flows beyond the routes:

- Login with a valid password lands on `redirectTo`; with an invalid one shows
  the error without navigating.
- `redirectTo` sanitization still rejects `//evil.example`.
- Visiting a protected route while signed out redirects to `/login` with the
  right `redirectTo`.
- Visiting `/login` while signed in redirects to `/`.
- A non-admin visiting `/admin/*` gets 403.
- Logout returns to `/login`.
- **A 429 does not log you out.** The one behaviour whose regression is
  invisible until it happens to a real user.
- Playback: a track streams, and the visualizer still runs (proving the
  analyser graph survived the `streamUrl` change).

**Build and container.** `mise run check`, the production build, and the image
built and run to confirm two processes, a working deep link and a passing
healthcheck.

## Scope

**In.** Render-mode change, the 23 load-file renames (20 page loads and the
three layout guards), the login rewrite, `lib/config.ts` with the base and
`mediaUrl()`, the 16 media-URL resolution points, the cold-start shell,
Dockerfile, nginx, entrypoint, the checklist, and the correction to
`docs/android-app-design.md`.

**Out.** CORS headers and `crossorigin="anonymous"` (P6). A settings screen for
the server address (P6). Service worker, manifest, install prompt (P4). Offline
anything (P5). Playwright (follow-up, before P4). Any feature work.

## Relationship to other sub-projects

P1 depends on nothing and unblocks everything remaining: P4 needs a static
bundle to put a service worker in front of, P5 needs client-side loads it can
serve from a local store, and P6 needs both plus the configurable base.

P0 is resolved and recorded in `docs/android-app-design.md`. P2 and P3 are
complete and independent of this work — P2 touched components and routes'
markup, not their loads, so the two do not overlap beyond the cover-URL
bindings, which P1 edits mechanically.
