# PWA Shell Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the static SPA installable and survive a cold launch with no
network: a precached shell, a web manifest with an icon set, and an auth guard
that renders an offline state instead of a 500 or a login bounce.

**Architecture:** A service worker precaches the build assets and the SPA
fallback document, serves hashed assets cache-first and navigations
network-first, and bypasses `/api/`, `/health` and `/admin/logs` entirely so
streaming, Range requests and the log proxy keep talking to the server. A pure
routing function decides which of those a request is, so the policy is unit
tested rather than eyeballed. The three auth guards stop interpreting failures
individually and share one classifier, which distinguishes 401 (log in) from a
dead network (offline) from everything else (error page).

**Tech Stack:** SvelteKit 2 (`$service-worker`, `adapter-static`), Svelte 5
runes, TypeScript, vitest (`environment: 'node'`), bun (never npm/pnpm), nginx,
rsvg-convert/ImageMagick for icon generation.

**Spec:** `docs/android-app-design.md` § P4 — PWA shell

## Global Constraints

- Package manager is **bun**. Never npm or pnpm.
- `mise run check` must stay at 0 errors and 0 warnings, including
  `svelte-check` over the new service worker.
- `apps/web` carries **no native dependency**. Capacitor plugins are read off
  the injected `globalThis.Capacitor.Plugins` global, the way
  `src/lib/player/media-session.svelte.ts` already does.
- Offline is **downloads-only** (spec, *Decisions taken*). P4 caches the app
  shell and nothing from `/api/`. No library mirror, no API response cache.
- Density stays compact: no hero sections, no full-page marketing states.
- Commit after every task. Do not squash tasks into one commit.

## Review Focus

Five failure modes the spec implies that no obvious task would exercise. Each
line names the test that pins it and the task that owns it.

1. **A `Range` request for `/api/tracks/<id>/stream` must never reach the cache
   path.** A service worker that answers Range requests from a full cached body
   breaks seeking and buffers whole FLACs in memory. Pinned by Task 3's
   `routeFor` test routing `/api/tracks/1/stream` to `bypass`, which keeps
   every Range request on the network whatever headers it carries.
2. **A deployed update must be picked up on the next load.** The shell names
   hashed assets; a cache-first navigation pins a dead bundle forever — the
   failure `infra/docker/nginx.conf` already guards against with `no-cache` on
   `index.html`. Pinned by Task 3's test that a navigation routes `network`
   (cache only as fallback), and Task 6's nginx `no-cache` on the worker.
3. **`navigator.onLine` lies.** It reports true on a LAN with the server down,
   on a captive portal, and on a VPN that resolves nothing. The guard must key
   on the API result, not the flag. Pinned by Task 4's classifier test:
   `status === null` → `offline` with no connectivity input at all.
4. **Offline on `/login`.** The `(auth)` guard calls the API too; offline it
   must render the offline state rather than erroring or looping. Pinned by
   Task 4's classifier test plus Task 7's checklist row for a cold offline
   `/login` — load functions are not unit tested anywhere in this repo, and
   P4 is not the place to build that harness.
5. **Non-GET and proxied paths must bypass the worker.** A cached POST or a
   swallowed `/admin/logs` proxy response is silent breakage. Pinned by Task 3's
   `routeFor` tests for `POST`, `/health` and `/admin/logs`.

## What P4 is not

P5 owns downloads. Three consequences the spec's P4 bullets imply but do not
spell out, settled here so no task invents them:

- **`requestPersistentStorage()` ships with no call site.** The spec requests
  persistence "on first download", and there is no download until P5. Task 5
  delivers the tested helper; P5 calls it.
- **The offline state has no Downloads link yet.** The spec's "pointing at
  Downloads" needs a route P5 creates. P4's panel offers a retry and an
  explanation; P5 adds the link in the same component.
- **The offline state replaces the whole protected layout.**
  `(protected)/+layout.ts` throws, so SvelteKit renders the root error page and
  unmounts the sidebar and the player bar with it. That is not a regression:
  the previous `error(500, …)` did the same. But P4 turns it from an incident
  into a routine state, and it makes "P5 adds the Downloads link in the same
  component" a link to a route that cannot render: `/downloads` will live under
  `(protected)`, whose guard throws offline. A `(protected)/+error.svelte`
  cannot fix it, because SvelteKit handles a failure in a layout's own `load`
  at the boundary above that layout. P5 needs the protected guard to resolve
  offline, with a cached user, and let the page render its own offline state
  inside the shell, or offline playback from downloads has no shell to play in.

## File Structure

| File | Responsibility |
|---|---|
| `apps/web/src/lib/state/connectivity.svelte.ts` | `Connectivity` rune store plus the browser and Capacitor sources behind one interface |
| `apps/web/src/lib/state/connectivity.test.ts` | Store transitions against a fake source |
| `apps/web/src/lib/services/auth-guard.ts` | `classifyGuardResult` — the one place a guard failure is interpreted |
| `apps/web/src/lib/services/auth-guard.test.ts` | 401 / network / 429 / 5xx classification |
| `apps/web/src/lib/service-worker/strategy.ts` | `routeFor(url, method, isNavigation, isPrecached)` — pure request routing policy |
| `apps/web/src/lib/service-worker/strategy.test.ts` | Bypass, asset, navigate and network cases |
| `apps/web/src/service-worker.ts` | Install/activate/fetch wiring; owns no policy |
| `apps/web/src/lib/state/storage-persistence.ts` | `requestPersistentStorage()` |
| `apps/web/src/lib/state/storage-persistence.test.ts` | Missing API, already-granted, request paths |
| `apps/web/static/manifest.webmanifest` | Name, colours, icon set, `display: standalone` |
| `apps/web/static/icon-{192,512}.png`, `icon-maskable-512.png` | Generated from `src/lib/assets/favicon.svg` |
| `apps/web/src/app.html` | Manifest link and the two theme-colour metas |
| `apps/web/src/routes/+error.svelte` | Offline branch alongside the existing error panel |
| `apps/web/src/routes/(protected)/+layout.ts`, `(protected)/admin/+layout.ts`, `(auth)/+layout.ts` | Consume the classifier |
| `apps/web/src/app.d.ts` | `App.Error` gains `offline?: boolean` |
| `infra/docker/nginx.conf` | `application/manifest+json` MIME type, `no-cache` for the worker and manifest |
| `docs/pwa-shell-checklist.md` | P4's acceptance test, walked in a browser |

---

### Task 1: The connectivity store

**Files:**
- Create: `apps/web/src/lib/state/connectivity.svelte.ts`
- Test: `apps/web/src/lib/state/connectivity.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  ```ts
  export interface ConnectivitySource {
      isOnline(): boolean;
      subscribe(onChange: (online: boolean) => void): () => void;
  }
  export class Connectivity {
      online: boolean; // $state
      constructor(source: ConnectivitySource);
      start(): () => void; // subscribes; returns the teardown
  }
  export function getConnectivity(): Connectivity; // lazy module singleton
  ```

- [ ] **Step 1: Write the failing tests**

`connectivity.test.ts`, driving a fake source that records its listener:

```ts
it('starts from the source current state')          // source offline → online === false
it('flips when the source reports a change')        // push(true) → online === true
it('unsubscribes when the teardown runs')
it('getConnectivity returns the same instance')
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd apps/web && bun run test src/lib/state/connectivity.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the implementation**

`Connectivity` holds `online = $state(...)` seeded from `source.isOnline()`;
`start()` subscribes and returns the unsubscribe.

Two sources in the same file, picked by `createConnectivitySource()`:

- `browserSource()` — `navigator.onLine`, plus `online`/`offline` window
  listeners. It must tolerate a missing `window`/`navigator`: report online
  and hand back a no-op teardown. Tests run under `environment: 'node'`,
  where `navigator.onLine` does not exist and `window` does not either, so
  without the guard the singleton test throws.
- `capacitorSource()` — returns `null` unless
  `globalThis.Capacitor?.Plugins?.Network` exists. Its `isOnline()` falls back
  to `navigator.onLine` until the first status resolves, because the plugin's
  `getStatus()` is a promise and the store's initial read is synchronous. Its
  `subscribe` registers `addListener('networkStatusChange', …)`, whose own
  return is a promise of a handle — keep the promise and call `.remove()` on it
  in the teardown.

`getConnectivity()` constructs once with
`capacitorSource() ?? browserSource()` and calls `start()`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd apps/web && bun run test src/lib/state/connectivity.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/state/connectivity.svelte.ts apps/web/src/lib/state/connectivity.test.ts
git commit -m "feat(web): track connectivity behind a source interface"
```

---

### Task 2: The manifest and the icon set

**Files:**
- Create: `apps/web/static/manifest.webmanifest`, `apps/web/static/icon-192.png`,
  `apps/web/static/icon-512.png`, `apps/web/static/icon-maskable-512.png`
- Modify: `apps/web/src/app.html`

**Interfaces:**
- Consumes: `apps/web/src/lib/assets/favicon.svg` as the icon source.
- Produces: `/manifest.webmanifest` and the three icon paths, referenced by the
  service worker's precache in Task 3 via `$service-worker`'s `files`.

- [ ] **Step 1: Generate the icons**

The mark is a thin outline with no fill, so every icon renders on an opaque
`#09090b` — the app's dark background, and the boot placeholder's. A
transparent outline disappears against a dark launcher, and a maskable icon
must be opaque by definition.

```bash
cd apps/web
rsvg-convert -w 192 -h 192 -b '#09090b' src/lib/assets/favicon.svg -o static/icon-192.png
rsvg-convert -w 512 -h 512 -b '#09090b' src/lib/assets/favicon.svg -o static/icon-512.png
# Maskable: the mark at 60% of the canvas, inside Android's 80% safe circle.
rsvg-convert -w 308 -h 308 -b '#09090b' src/lib/assets/favicon.svg -o /tmp/mark-308.png
magick /tmp/mark-308.png -background '#09090b' -gravity center -extent 512x512 static/icon-maskable-512.png
```

The PNGs are committed, so the Docker build needs no rasterizer.

- [ ] **Step 2: Write the manifest**

`apps/web/static/manifest.webmanifest`:

```json
{
	"name": "Amaterasu Player",
	"short_name": "Amaterasu",
	"description": "Self-hosted music library and player",
	"start_url": "/",
	"scope": "/",
	"display": "standalone",
	"background_color": "#09090b",
	"theme_color": "#09090b",
	"icons": [
		{ "src": "/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any" },
		{ "src": "/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any" },
		{ "src": "/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
	]
}
```

- [ ] **Step 3: Link it from the shell**

In `apps/web/src/app.html`, inside `<head>`, above `%sveltekit.head%`:

```html
<link rel="manifest" href="/manifest.webmanifest" />
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#ffffff" />
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#09090b" />
```

The manifest's single `theme_color` cannot follow the theme; the two metas can,
and browsers prefer them. iOS `apple-touch-icon` is deliberately absent — iOS
is out of scope per the spec.

- [ ] **Step 4: Verify the build carries them**

Run: `cd apps/web && bun run build && ls build/manifest.webmanifest build/icon-*.png`
Expected: all four files listed.

- [ ] **Step 5: Commit**

```bash
git add apps/web/static apps/web/src/app.html
git commit -m "feat(web): add the web manifest and app icon set"
```

---

### Task 3: The service worker

**Files:**
- Create: `apps/web/src/lib/service-worker/strategy.ts`,
  `apps/web/src/lib/service-worker/strategy.test.ts`,
  `apps/web/src/service-worker.ts`

**Interfaces:**
- Consumes: Task 2's static files (precached through `$service-worker`'s
  `files`).
- Produces:
  ```ts
  export type Route = 'bypass' | 'asset' | 'navigate' | 'network';
  export function routeFor(
      url: URL,
      method: string,
      isNavigation: boolean,
      isPrecached: (pathname: string) => boolean,
  ): Route;
  ```
  `isPrecached` is how the policy stays pure: the worker owns the asset list
  (`$service-worker`'s `build` and `files`), the policy only asks whether a
  path is in it. A prefix guess would misclassify every file in `static/`.
  ```ts
  ```

- [ ] **Step 1: Write the failing tests**

`strategy.test.ts`, with
`routeFor(new URL(path, 'http://localhost'), method, isNav, precached)` where
`precached` is a fake backed by a `Set` holding `/_app/immutable/x.js` and
`/icon-192.png`:

```ts
it('bypasses every /api/ request')                  // '/api/tracks/1/stream' → 'bypass'
it('bypasses /health and /admin/logs')              // both → 'bypass'
it('bypasses non-GET requests')                     // POST '/api/auth/sign-in' → 'bypass'
it('serves hashed build assets as assets')          // '/_app/immutable/x.js' → 'asset'
it('serves static files as assets')                 // '/icon-192.png' → 'asset'
it('routes navigations to the network first')       // isNav → 'navigate'
it('routes anything else to the network')           // '/unknown.txt' → 'network'
```

The first case carries this comment, because it is the one that fails
silently: a Range request answered from a cached full body breaks seeking.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd apps/web && bun run test src/lib/service-worker/strategy.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `routeFor`**

Order matters: non-GET and the three server-owned prefixes (`/api/`,
`/health`, `/admin/logs`) lose first, then navigations, then `isPrecached`,
then everything else. Keep the prefixes in one exported constant so
Task 6's nginx locations and this list stay legible side by side.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd apps/web && bun run test src/lib/service-worker/strategy.test.ts`
Expected: PASS.

- [ ] **Step 5: Write `src/service-worker.ts`**

Start with the typing preamble SvelteKit documents, or `svelte-check` fails on
`self`:

```ts
/// <reference types="@sveltejs/kit" />
/// <reference lib="esnext" />
/// <reference lib="webworker" />
const sw = self as unknown as ServiceWorkerGlobalScope;
```

Then, with `build`, `files`, `version` and `base` from `$service-worker`
(and `import.meta.env.DEV` for the dev guard — plain Vite, so it does not
depend on `$app/environment` resolving inside a worker bundle):

- `CACHE = \`cache-${version}\``.
- **install:** `cache.addAll([...build, ...files])`, then explicitly
  `cache.add(new Request(\`${base}/\`, { cache: 'reload' }))`. That last line is
  load-bearing: `build` and `files` do **not** include the SPA fallback
  document, so without it a cold offline launch has no shell to render.
  Finish with `sw.skipWaiting()`.
- **activate:** delete every cache key that is not `CACHE`, then
  `sw.clients.claim()`.
- **fetch:** return immediately when `import.meta.env.DEV` — in dev Vite serves the assets and
  caching them breaks HMR. Otherwise switch on
  `routeFor(url, event.request.method, event.request.mode === 'navigate', (p) => ASSETS.has(p))`,
    where `ASSETS` is a `Set` of the precached paths:
  - `bypass` — return without calling `respondWith`.
  - `asset` — cache first, network as fallback.
  - `navigate` — network first; on failure serve the cached `${base}/`. This is
    what makes a deploy visible on the next load instead of pinning a dead
    bundle.
  - `network` — network first, cache as fallback, and do not populate the cache.

- [ ] **Step 6: Verify the worker builds and type-checks**

Run: `cd apps/web && bun run build && ls build/service-worker.js && cd ../.. && mise run check`
Expected: the worker is emitted; check is 0 errors, 0 warnings.

- [ ] **Step 7: Commit**

```bash
git add apps/web/src/lib/service-worker apps/web/src/service-worker.ts
git commit -m "feat(web): precache the app shell in a service worker"
```

---

### Task 4: One classifier for the three guards, and the offline state

**Files:**
- Create: `apps/web/src/lib/services/auth-guard.ts`,
  `apps/web/src/lib/services/auth-guard.test.ts`
- Modify: `apps/web/src/app.d.ts`,
  `apps/web/src/routes/(protected)/+layout.ts`,
  `apps/web/src/routes/(protected)/admin/+layout.ts`,
  `apps/web/src/routes/(auth)/+layout.ts`,
  `apps/web/src/routes/+error.svelte`

**Interfaces:**
- Consumes: `getConnectivity()` from Task 1; `api()`'s `Result` shape, whose
  `status` is `null` only on a network failure.
- Produces:
  ```ts
  export type GuardOutcome = 'authenticated' | 'login' | 'offline' | 'error';
  export function classifyGuardResult(status: number | null): GuardOutcome;
  ```

- [ ] **Step 1: Write the failing tests**

`auth-guard.test.ts`:

```ts
it('treats 401 as a login redirect')            // 401 → 'login'
it('treats a null status as offline')           // null → 'offline'
it('treats 429 as an error, not a logout')      // 429 → 'error'
it('treats 500 as an error')                    // 500 → 'error'
it('treats 200 as authenticated')               // 200 → 'authenticated'
```

The 429 case is the regression `docs/spa-conversion-checklist.md` records: the
admin guard redirected on *any* failure, so a rate-limited guard request threw
an admin off the page. Routing all three guards through this function is what
makes that unrepresentable.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd apps/web && bun run test src/lib/services/auth-guard.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `classifyGuardResult`**

`401` → `login`; `null` → `offline`; a status at or above 400 → `error`;
otherwise `authenticated`. It deliberately takes no connectivity argument:
`navigator.onLine` reports true on a LAN with the server down, so the fetch
result is the only honest signal.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd apps/web && bun run test src/lib/services/auth-guard.test.ts`
Expected: PASS.

- [ ] **Step 5: Widen `App.Error`**

In `apps/web/src/app.d.ts`:

```ts
interface Error {
	message: string;
	offline?: boolean;
}
```

- [ ] **Step 6: Route the three guards through the classifier**

Each guard switches on the outcome:

- `(protected)/+layout.ts` — `login` → `redirect(303, \`/login?redirectTo=${url.pathname}\`)`;
  `offline` → `error(503, { message: "You're offline", offline: true })`;
  `error` → the existing `error(status …)` call, unchanged.
- `(protected)/admin/+layout.ts` — the same four branches. This replaces its
  current `if (errorMessage) redirect(…)`, which is the bug above.
- `(auth)/+layout.ts` — it redirects *away* when a session exists, so only
  `authenticated` redirects to `/`. Every other outcome, `offline` included,
  falls through and renders the login form; a login page that errors offline
  leaves no way back.

- [ ] **Step 7: Add the offline branch to the error page**

In `apps/web/src/routes/+error.svelte`, when `page.error?.offline` is true,
render the offline panel instead of the status panel: a heading, one line of
explanation, and a "Try again" button calling `invalidateAll()`. Add an
`$effect` that calls `invalidateAll()` when `getConnectivity().online` turns
true, so reconnecting recovers without a tap. Keep the existing panel for
every other error. Leave a comment marking where P5 adds the Downloads link.

- [ ] **Step 8: Run the suite and checks**

Run: `cd apps/web && bun run test && cd ../.. && mise run check`
Expected: all tests pass; check is 0 errors, 0 warnings.

- [ ] **Step 9: Commit**

```bash
git add apps/web/src/lib/services/auth-guard.ts apps/web/src/lib/services/auth-guard.test.ts apps/web/src/app.d.ts apps/web/src/routes
git commit -m "feat(web): render an offline state instead of erroring out of the guards"
```

---

### Task 5: Persistent storage helper

**Files:**
- Create: `apps/web/src/lib/state/storage-persistence.ts`,
  `apps/web/src/lib/state/storage-persistence.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  ```ts
  export function requestPersistentStorage(
      storage?: Pick<StorageManager, 'persist' | 'persisted'>,
  ): Promise<boolean>;
  ```
  The parameter defaults to `globalThis.navigator?.storage` and exists so the
  tests can inject one under `environment: 'node'`.

- [ ] **Step 1: Write the failing tests**

`storage-persistence.test.ts`:

```ts
it('returns false when the Storage API is missing')     // undefined → false, no throw
it('returns true without asking when already persisted')// persist() not called
it('requests persistence when not yet granted')
it('returns false when the request is refused')
```

Private-browsing and older WebViews have no `navigator.storage`, so the
missing-API case is the one that matters most.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd apps/web && bun run test src/lib/state/storage-persistence.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement it**

Feature-detect, return `true` early when `persisted()` already resolves true,
otherwise return `persist()`. Document in the module header that P5's first
download is the call site, and that P4 ships it uncalled on purpose.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd apps/web && bun run test src/lib/state/storage-persistence.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/state/storage-persistence.ts apps/web/src/lib/state/storage-persistence.test.ts
git commit -m "feat(web): add a persistent-storage request helper"
```

---

### Task 6: Serve the manifest and worker correctly

**Files:**
- Modify: `infra/docker/nginx.conf`

**Interfaces:**
- Consumes: Task 2's manifest, Task 3's emitted `service-worker.js`.
- Produces: nothing code-facing.

- [ ] **Step 1: Add the manifest MIME type**

nginx's bundled `mime.types` has no entry for `.webmanifest`, so it would be
served as `application/octet-stream`. Set it on the manifest's own location in
the next step with `default_type application/manifest+json;` rather than a
second `types` block in `http`: a same-context `types` block risks replacing
the included map wholesale, which would serve every stylesheet and bundle as
`application/octet-stream`. One exact-match location cannot.

- [ ] **Step 2: Keep the worker and manifest out of the HTTP cache**

Both have unhashed URLs, and a stale worker script pins an old app. Alongside
the existing `location = /index.html` block:

```nginx
location = /service-worker.js {
    root /app/web;
    add_header Cache-Control "no-cache";
}

location = /manifest.webmanifest {
    root /app/web;
    default_type application/manifest+json;
    add_header Cache-Control "no-cache";
}
```

- [ ] **Step 3: Build the image and verify the headers**

```bash
docker build -t amaterasu-p4-verify:latest .
```
Run it, then:
```bash
curl -sI localhost:<port>/manifest.webmanifest | grep -i 'content-type\|cache-control'
curl -sI localhost:<port>/service-worker.js   | grep -i 'content-type\|cache-control'
```
Expected: `application/manifest+json` and `no-cache` for the manifest;
`no-cache` for the worker.

- [ ] **Step 4: Commit**

```bash
git add infra/docker/nginx.conf
git commit -m "fix(docker): serve the manifest with its own type and never cache the worker"
```

---

### Task 7: The P4 checklist and the walkthrough

**Files:**
- Create: `docs/pwa-shell-checklist.md`
- Modify: `docs/android-app-design.md` (the P4 section)

**Interfaces:**
- Consumes: everything above.
- Produces: P4's acceptance test.

- [ ] **Step 1: Write the checklist**

`docs/pwa-shell-checklist.md`, in the shape of
`docs/spa-conversion-checklist.md` — a row is only ticked once it has been
seen in a browser against the built image, not the dev server:

```markdown
- [ ] DevTools → Application → Manifest shows the name, colours and all three icons with no errors.
- [ ] The install affordance appears, and the installed window opens standalone with the icon.
- [ ] DevTools → Application → Service workers shows it activated, and Cache Storage holds the shell and build assets.
- [ ] Offline cold launch: with the network off, a fresh tab on `/albums` renders the app and the offline panel, not the browser's error page.
- [ ] Reconnecting recovers the route without a tap.
- [ ] "Try again" recovers the route while still offline → stays on the offline panel, no error page.
- [ ] Offline, a cold load of `/login` renders the sign-in form rather than an error page.
- [ ] Online, `/login` still signs in, and `/albums` still loads: the worker is not intercepting `/api/`.
- [ ] Playback works and seeking inside a track still works (Range requests reach the server).
- [ ] `/admin/logs` still renders the proxied Grafana view.
- [ ] A rate-limited `/admin` reload shows 429 on `/admin` rather than bouncing (the regression Task 4 fixes).
- [ ] Media Session metadata is still populated after the worker lands (it is pre-existing; this is a regression check).
- [ ] A rebuild with a changed asset is picked up on the next load, with no stale-bundle blank screen.
```

- [ ] **Step 2: Point the design doc at this plan**

At the end of `docs/android-app-design.md`'s P4 section, in the form P1 uses:

```markdown
Media Session landed early, with the P0 spike: `apps/web/src/lib/player/media-session.svelte.ts`
already covers metadata, artwork, position state and transport handlers, with
the Capacitor bridge and the `navigator.mediaSession` fallback.

Planned in `docs/pwa-shell-plan.md`, verified against
`docs/pwa-shell-checklist.md`.
```

- [ ] **Step 3: Walk the checklist**

Fill in every row against the image built in Task 6. Any failure is a bug in
an earlier task — fix it there, in its own commit.

- [ ] **Step 4: Final verification**

Run: `mise run check` — expected: cargo check, clippy and the frontend checks
pass.
Run: `cd apps/web && bun run test` — expected: all pass, with four new test
files (connectivity, auth-guard, strategy, storage-persistence).

- [ ] **Step 5: Commit**

```bash
git add docs/pwa-shell-checklist.md docs/android-app-design.md
git commit -m "docs: add the P4 checklist and record the walkthrough"
```
