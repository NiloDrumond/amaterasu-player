# PWA Shell Verification Checklist

P4's acceptance test. Plan: `docs/pwa-shell-plan.md`. A row is ticked only once
it has been **seen in a browser against the built image**, not the dev server:
a service worker is only registered by a production build, so `vite dev` proves
nothing here. A *cold load* means pasting the URL into a fresh tab, not
navigating to it.

**Status: written, not yet walked.** Every row below is unticked. Nothing in this
file records a browser result.

## Walkthrough: not yet done

When it is walked, record here, as the P1 checklist does: the image tag and the
commit it was built from, the port and compose project, which account was used,
and which rows needed a human. Record defects found under "Defects found during
the walkthrough" below rather than editing a row to make it pass.

Test setup the rows assume:

- Build the Docker image from the working tree and run it; open it over
  `http://localhost` (a secure context, so the worker can register).
- Sign in once online before going offline, so the session exists.
- "Network off" means DevTools → Network → Offline (or the OS network disabled),
  applied to the tab under test.
- For the rate-limit row, an account that can drain the limiter, as in P1.

## Already verified automatically

Checked by machine during implementation, not in a browser.

- `mise run check` passes: cargo check, `svelte-check` at 0 errors and 0
  warnings, prettier and eslint clean.
- The frontend suite is 14 files / 93 tests green. Four files are new in P4:
  the connectivity store, the auth-guard classifier, the service worker's
  routing strategy, and the persistent-storage helper.

What these do **not** prove: that the worker registers, activates, precaches
the right files, or intercepts (or declines to intercept) the right requests in
a real browser. The strategy tests cover the routing decision as a pure
function; the rows below cover everything around it.

## Manifest and install

- [ ] DevTools → Application → Manifest shows the name, colours and all three icons with no errors.
- [ ] The install affordance appears, and the installed window opens standalone with the icon.

## Service worker

- [ ] DevTools → Application → Service workers shows it activated, and Cache Storage holds the shell and build assets.
- [ ] A rebuild with a changed asset is picked up on the next load, with no stale-bundle blank screen.

## Offline behaviour

- [ ] Offline cold launch: with the network off, a fresh tab on `/albums` renders the app and the offline panel, not the browser's error page.
- [ ] Reconnecting recovers the route without a tap.
- [ ] "Try again" recovers the route while still offline: it stays on the offline panel, no error page.
- [ ] Offline, a cold load of `/login` renders the sign-in form rather than an error page.

## The worker stays out of the way

- [ ] Online, `/login` still signs in, and `/albums` still loads: the worker is not intercepting `/api/`.
- [ ] Playback works and seeking inside a track still works (Range requests reach the server).
- [ ] `/admin/logs` still renders the proxied Grafana view.
- [ ] A rate-limited `/admin` reload shows 429 on `/admin` rather than bouncing (the regression Task 4 fixes).
- [ ] Over plain HTTP on a LAN address (not `localhost`), sign-in, browsing and playback work normally, and the missing worker (no Service workers entry, no install prompt) is the documented secure-context behaviour rather than a surprise.
- [ ] Media Session metadata is still populated after the worker lands (it is pre-existing; this is a regression check).

## Defects found during the walkthrough

None recorded: the walkthrough has not happened. Any failure above is a bug in
an earlier task; fix it there, in its own commit, and list it here.
