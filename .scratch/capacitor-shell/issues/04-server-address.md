# 04: Server address: onboarding and Change server

**What to build:** The pure server-address module and the screens it drives, walkable in a browser at `https://localhost` against a Server on another origin, as the P6a walkthrough was. Source: `spec.md`, "Server address", "The P6a dev setting is removed", user stories 2–12 and 19–26.

The module takes `fetch`, the device settings store from ticket 01 and the build's rules (release or dev) as inputs. It normalises, applies the scheme rule, probes `GET {address}/api/server` with a timeout (`unreachable` / `not-amaterasu` / `server`), warns when the version is older than the minimum, saves `{ address, instanceId }`, and decides Change server: replace on the same `instanceId`; on a different one, confirm with the Downloads and Outbox counts, then clear in the spec's order and store the new address last.

The SvelteKit client `init` hook reads the stored address and sets the API base before the first load. The `VITE_DEV_API_BASE` override in `hooks.client.ts` goes. An onboarding route asks for the address. The sign-in screen shows the current address and a "Change server" link when an address is stored. Sending every route to onboarding when no address is stored is app-only: add an "in the app" check (Capacitor platform is native, feature-detected at runtime, no Capacitor import in the browser bundle) and gate on it. Ticket 06 makes it true. The browser with no stored address keeps an empty API base and never sees onboarding unless navigated to it.

The minimum Server version is the first release that ships P6a. If no tag contains it yet, use the next minor after the latest tag and say so in a comment.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] Unit tests, against a fake `fetch` and an in-memory settings store, covering each bullet under "Server address (web, unit)" in the spec's Testing Decisions
- [ ] The onboarding screen shows each outcome's message: needs `https`, can't reach (mentioning an old Server), not an Amaterasu Server, too-old warning naming both versions with a way to continue
- [ ] Sign-in shows the address and "Change server"; a different Server asks first with counts; cancel changes nothing
- [ ] `VITE_DEV_API_BASE` is gone from code and docs; the browser deployment with an empty base is unchanged
- [ ] In the browser at `https://localhost`, onboarding against a local Server stores the address and reaches sign-in
- [ ] `mise run check` is at 0 errors and 0 warnings, and the web tests pass
