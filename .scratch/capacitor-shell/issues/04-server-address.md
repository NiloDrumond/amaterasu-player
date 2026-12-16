# 04: Server address: onboarding and Change server

**What to build:** The pure server-address module and the screens it drives, walkable in a browser at `https://localhost` against a Server on another origin, as the P6a walkthrough was. Source: `spec.md`, "Server address", "The P6a dev setting is removed", user stories 2–12 and 19–26.

The module takes `fetch`, the device settings store from ticket 01 and the build's rules (release or dev) as inputs. It normalises, applies the scheme rule, probes `GET {address}/api/server` with a timeout (`unreachable` / `not-amaterasu` / `server`), warns when the version is older than the minimum, saves `{ address, instanceId }`, and decides Change server: replace on the same `instanceId`; on a different one, confirm with the Downloads and Outbox counts, then clear in the spec's order and store the new address last.

The SvelteKit client `init` hook reads the stored address and sets the API base before the first load. The `VITE_DEV_API_BASE` override in `hooks.client.ts` goes. An onboarding route asks for the address. The sign-in screen shows the current address and a "Change server" link when an address is stored. Sending every route to onboarding when no address is stored is app-only: add an "in the app" check (Capacitor platform is native, feature-detected at runtime, no Capacitor import in the browser bundle) and gate on it. Ticket 06 makes it true. The browser with no stored address keeps an empty API base and never sees onboarding unless navigated to it.

The minimum Server version is the first release that ships P6a. If no tag contains it yet, use the next minor after the latest tag and say so in a comment.

**Blocked by:** 01

**Status:** resolved

- [x] Unit tests, against a fake `fetch` and an in-memory settings store, covering each bullet under "Server address (web, unit)" in the spec's Testing Decisions
- [x] The onboarding screen shows each outcome's message: needs `https`, can't reach (mentioning an old Server), not an Amaterasu Server, too-old warning naming both versions with a way to continue
- [x] Sign-in shows the address and "Change server"; a different Server asks first with counts; cancel changes nothing
- [x] `VITE_DEV_API_BASE` is gone from code and docs; the browser deployment with an empty base is unchanged
- [x] In the browser at `https://localhost`, onboarding against a local Server stores the address and reaches sign-in
- [x] `mise run check` is at 0 errors and 0 warnings, and the web tests pass

**Verified:** the browser box was checked locally: a dev build (`bun run build --mode development`) served by `nginx:stable` at `https://localhost` with a self-signed cert, a local Server from `cargo run` at `http://127.0.0.1:8080` (version `0.1.0`), and headless Chrome with a throwaway profile driven over the DevTools protocol. With no address, `/login` showed no "Change server" and nothing was stored. At `/server`: `localhost` (nginx's HTML) gave "isn't an Amaterasu Server"; `http://127.0.0.1:9` gave "can't reach", mentioning an old Server; `  http://127.0.0.1:8080/ ` warned "version 0.1.0, older than the 0.2.0"; "Continue anyway" stored `{ address: "http://127.0.0.1:8080", instanceId }` and landed on sign-in showing the address and "Change server", also after a reload. Change server to `http://localhost:8080` (same instance) went straight to sign-in with the new address. A fake different Server (nginx answering `/other/api/server` with another `instanceId`) opened the confirmation with both counts; Cancel left the address as it was; Switch stored the new address and landed on sign-in.

**Notes for ticket 06:**
- "In the app" is `isNativeApp()` in `apps/web/src/lib/platform.ts`: `globalThis.Capacitor?.isNativePlatform?.() === true`. It is false everywhere until the shell injects Capacitor.
- The build rule is `buildRules` in `apps/web/src/lib/services/server-data.ts`: `allowHttp` is `import.meta.env.MODE !== 'production'`. So the dev APK's bundle must be built with `--mode development` and the release APK's with the default production mode.
- The preferences-backed stores must be selected at the top of `init` in `apps/web/src/hooks.client.ts`, before `bootServerAddress()`: `setDeviceSettingsStore(...)` and `setCredentialStore(...)`, both behind `isNativeApp()`.
- `MINIMUM_SERVER_VERSION` is `0.2.0`: no release tag exists yet, so it is the next minor after the Cargo fallback `0.1.0`. Revisit when the first tag with P6a is cut.

## Comments

**2026-12-15, phone walk:** at the listener's request, the "can't reach" message no longer adds "A Server too old for this app also looks like this". It showed on every unreachable address and read as a misdiagnosis. The spec's reason (an old Server's CORS failure looks unreachable) stands, but the hint was judged not worth it.
