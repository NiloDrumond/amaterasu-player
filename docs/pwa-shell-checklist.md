# PWA Shell Verification Checklist

P4's acceptance test. Plan: `docs/pwa-shell-plan.md`. A row is ticked only once
it has been **seen in a browser against the built image**, not the dev server:
a service worker only precaches and serves requests in a production build, so
`vite dev` proves nothing here. A *cold load* means pasting the URL into a fresh tab, not
navigating to it.

## Browser walkthrough: done 2026-10-19

Walked in Chrome (Claude in Chrome) against the shipped configuration:

- Image `amaterasu-p4-verify:latest` (`83b682b375cc`), built from the working
  tree at `efd4192` — the tip of P4, fix wave included. The previous session's
  image predated the fix wave and was discarded rather than walked.
- Run as compose project `p4verify` on `http://localhost:4599`, with its own
  postgres and `/home/nilo/Music` mounted read-only. The initial scan produced
  **378 tracks, 12 albums, 18 artists**, matching P1.
- For the `/admin/logs` row only, the monitoring overlay
  (`docker-compose.monitoring.yml`, repointed at port 4599) was run alongside
  it, so Loki and Grafana were live.
- Signed in as a **throwaway admin bootstrapped into the throwaway database**,
  `p4verify@test.local`, with a generated test password. The real
  `apps/server/.env` admin password was not read or used: a generated
  credential against a disposable localhost stack is the safer equivalent, and
  nothing in these rows depends on which account is used.
- LAN address for the plain-HTTP row: `http://192.168.1.65:4599`.

One row needed a human: whether Chrome offers the install affordance and
whether the installed window opens standalone with the icon. **Confirmed by
Nilo on 2026-10-19** — installed, and the installed window worked fine. Every
row is settled.

### Two substitutions, and why they are faithful

**The DevTools panels were read through their APIs, not their UI.** The
extension drives pages, not the DevTools window, so the Application-panel rows
were verified by calling what those panels display:
`navigator.serviceWorker.getRegistration()`, `caches.keys()` and the cache's
own `keys()`, a `fetch` and parse of the manifest, and an `Image()` probe per
icon. These are the panel's data source, not a proxy for it.

**"Network off" was a real server outage, plus the real events.** Rather than
DevTools' Offline toggle, the app container was stopped, so requests genuinely
failed at the socket. That is the stricter test and the realistic one for this
app: a music server on a LAN goes away far more often than the client's radio
does. The one thing a stopped server does *not* do is flip
`navigator.onLine` — it stays `true`, which is exactly why `api()`'s
`status === null` is the app's offline signal. So for the reconnect row the
`offline` and `online` events the connectivity store subscribes to were
dispatched on `window` while the server really was down and then really was
back. The events are the browser's own; only their trigger was synthetic.

## Already verified automatically

Checked by machine during implementation, not in a browser.

- `mise run check` passes: cargo check, `svelte-check` at 0 errors and 0
  warnings, prettier and eslint clean.
- The frontend suite is 14 files / 96 tests green. Four files are new in P4:
  the connectivity store, the auth-guard classifier, the service worker's
  routing strategy, and the persistent-storage helper.

What these do **not** prove: that the worker registers, activates, precaches
the right files, or intercepts (or declines to intercept) the right requests in
a real browser. The strategy tests cover the routing decision as a pure
function; the rows below cover everything around it.

## Manifest and install

- [x] DevTools → Application → Manifest shows the name, colours and all three icons with no errors.
      Served as `application/manifest+json` (the Task 6 nginx fix). Parsed
      without error: name `Amaterasu Player`, short_name `Amaterasu`, `id` `/`,
      `start_url` `/`, `scope` `/`, `display: standalone`, background and theme
      both `#09090b`. All three icons loaded at their declared sizes — 192×192
      `any`, 512×512 `any`, 512×512 `maskable`. Both `theme-color` metas are
      present (light `#ffffff`, dark `#09090b`).
- [x] The install affordance appears, and the installed window opens standalone with the icon.
      **Confirmed by Nilo on 2026-10-19**: installed from Chrome, and the
      installed window worked fine. Machine-checked beforehand: every input
      Chrome requires was in place — secure context, an activated worker with
      a fetch handler, and a manifest with `id`, `start_url`, `scope`,
      `display: standalone` and 192px + 512px icons. `beforeinstallprompt`
      itself could not be observed, because a listener can only be attached
      after the event has already fired on load, so the omnibox icon and the
      installed window were the only honest evidence and needed a person.

## Service worker

- [x] DevTools → Application → Service workers shows it activated, and Cache Storage holds the shell and build assets.
      Registration scope `http://localhost:4599/`, script `/service-worker.js`,
      active and `activated`, page controlled, nothing installing or waiting.
      Exactly one cache, `cache-1792402918047`, holding **131 entries**: 125
      `/_app/immutable/*`, plus `/manifest.webmanifest`, the three icons,
      `/robots.txt` — and **`/`**, the SPA fallback document, which neither
      `build` nor `files` contains and which the install step adds explicitly.
      That entry is what makes the offline rows below possible.
- [x] A rebuild with a changed asset is picked up on the next load, with no stale-bundle blank screen.
      A second image was built whose only difference was the `/albums` heading
      text. After swapping it in, the **first** load showed the new heading,
      with the full album list rendered — no blank screen, no stale bundle. The
      cache key had rolled to `cache-1792403608402` and the old key was gone,
      so the scoped purge collected its own predecessor and nothing else.
      Swapping the `efd4192` image back reproduced it in reverse: old heading,
      original cache key, 131 entries.

## Offline behaviour

- [x] Offline cold launch: with the network off, a fresh tab on `/albums` renders the app and the offline panel, not the browser's error page.
      Server stopped, fresh tab, URL pasted: the app booted from the cached
      shell and drew **"You're offline / Can't reach the server. Try again once
      you're connected."** Chrome's `ERR_CONNECTION_REFUSED` page never appeared.
- [x] Reconnecting recovers the route without a tap.
      From that offline panel: `offline` dispatched, server restarted, `online`
      dispatched — and `/albums` rendered itself, sidebar, twelve albums and
      player bar, with nothing clicked.
- [x] "Try again" recovers the route while still offline: it stays on the offline panel, no error page.
      Clicked with the server still down: stays on `/albums`, still the offline
      panel. No error page, no bounce, no loop.
- [x] Offline, a cold load of `/login` renders the sign-in form rather than an error page.
      Fresh tab, server still down: the full sign-in form — email, password and
      submit. This is the `(auth)` guard's move to `getCurrentUser()` proving
      itself; the raw `fetch` it replaced would have thrown here.

## The worker stays out of the way

- [x] Online, `/login` still signs in, and `/albums` still loads: the worker is not intercepting `/api/`.
      Re-run with the worker **controlling the page**, not just registered:
      sign-out returned 200 and the very next `/api/auth/me` returned **401**,
      not a replayed 200; a cold `/albums` redirected to
      `/login?redirectTo=/albums`; signing in through the form landed on
      `/albums` with data. The cache holds **zero** `/api/` entries.
- [x] Playback works and seeking inside a track still works (Range requests reach the server).
      `readyState` 4, playing, `currentTime` 4.96 → 8.96 over four seconds, and
      a seek to 61.3s landed. A Range request returned **206** with
      `content-range: bytes 0-1023/14866560` and `accept-ranges: bytes`.
- [x] `/admin/logs` still renders the proxied Grafana view.
      With Loki and Grafana up, `/admin/logs` rendered the real Grafana UI —
      signed in through the proxy's header auth, title `Grafana`, dashboards
      section drawn — while the worker was registered and controlling the
      origin. Before the overlay was started the same URL returned the
      server's own `Grafana proxy disabled`, which is the same proof from the
      other direction: an intercepting worker would have answered with the
      cached SPA shell either time.
- [x] A rate-limited `/admin` reload shows 429 on `/admin` rather than bouncing (the regression Task 4 fixes).
      With the protected limiter held at zero tokens, loading `/admin` **stayed
      on `/admin`** and rendered `429 Too Many Requests`. P1 recorded the
      opposite — the admin landing on `/` — as a known gap; Task 4's classifier
      closes it.
- [x] Over plain HTTP on a LAN address (not `localhost`), sign-in, browsing and playback work normally, and the missing worker (no Service workers entry, no install prompt) is the documented secure-context behaviour rather than a surprise.
      On `http://192.168.1.65:4599`: `isSecureContext` false,
      `navigator.serviceWorker` **absent from the API surface entirely**,
      `caches` undefined — and sign-in, `/albums` and playback (206 Range) all
      behaved exactly as on `localhost`, with a clean console. The app degrades
      by simply not having a worker, which is what the README now documents.
- [x] Media Session metadata is still populated after the worker lands (it is pre-existing; this is a regression check).
      `navigator.mediaSession.metadata`: title `Souls`, artist `David Fenn`,
      album `Titan Souls`, **3 artwork entries** (96×96, 256×256, 512×512),
      `playbackState` `playing`.

## Defects found during the walkthrough

**None in P4's code.** Two things worth recording, neither new and neither a
blocker:

1. **The offline panel unmounts the protected layout** — no sidebar, no player
   bar, while the offline error is showing. Confirmed in the browser, as the
   whole-branch review predicted. It matters for P5, which wants a Downloads
   link on that panel reachable while offline; the placeholder comment is
   already in `+error.svelte`. Tracked as P5 work, not a P4 defect.
2. **Not a defect:** the player bar restored a track id from a previous
   database and its stream 404'd. An artifact of wiping the throwaway volumes
   while the origin's `localStorage` survived — it cannot happen to a real
   library, and playing any live track worked immediately.

## Test data left behind in the throwaway stack

An admin `p4verify@test.local`, plus Grafana and Loki volumes. None of it
touches your own data; tear the whole thing down with:

```
docker compose -p p4verify \
  -f /tmp/claude-1000/-home-nilo-dev-amaterasu-player/9474c7ff-6c97-4a93-a5b6-8f17bd482af3/scratchpad/verify-compose.yml \
  -f /tmp/claude-1000/-home-nilo-dev-amaterasu-player/9474c7ff-6c97-4a93-a5b6-8f17bd482af3/scratchpad/monitoring-p4.yml \
  down -v
```
