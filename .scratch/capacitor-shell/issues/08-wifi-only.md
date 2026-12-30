# 08: Wi-Fi only downloads in the app

**What to build:** In the app, downloads wait for Wi-Fi by default. Source: `spec.md`, "Wi-Fi only", user stories 58–64.

The queue takes a network-kind source as an injected dependency, like `Connectivity`. Only `cellular` holds downloads back; `wifi` and `unknown` allow. Held tracks keep their place and show "Waiting for Wi-Fi" on their rows and on the Downloads page. Joining Wi-Fi or turning the setting off starts them in queue order. A track downloading when the network turns cellular is aborted and requeued at the front, with no retry used and nothing stored. The setting lives in the device settings store, on by default, and is shown on the Downloads page only in the app. In the app the source is backed by `@capacitor/network`; in the browser it always allows.

**Blocked by:** 02, 06

**Status:** resolved

- [x] `downloads.test.ts`: each Wi-Fi only case under "Download queue (web, unit)" in the spec's Testing Decisions
- [x] The setting shows on the Downloads page in the app only
- [x] `mise run check` is at 0 errors and 0 warnings, the web tests pass, and the debug APK still builds
- [x] On a phone (human, ticket 10's checklist): waiting on cellular, resuming on Wi-Fi, abort when Wi-Fi drops

**Done:**
- `$lib/state/network-kind.ts`: `NetworkKindSource` (`current()`, `subscribe()`). In the app it reads `connectionType` from the injected `Network` plugin, `unknown` until `getStatus()` answers; in the browser it is always `unknown`, so nothing is held.
- `device-settings.ts`: `wifiOnly()` / `setWifiOnly()`, on unless stored `off`.
- `Downloads` takes `network` and `wifiOnly: { get, set }` deps, reads the setting before the first job, and exposes `wifiOnly`, `setWifiOnly()`, `isWaitingForWifi(id)` and `waitingForWifi`. Held means Wi-Fi only on and `cellular`; the pump starts nothing while held.
- Becoming held aborts running jobs without the `cancelled` flag that `#cancel` sets. `#run`'s catch deletes bytes and record either way, then a held job is requeued with a fresh controller, before every job queued after it (each job has a queue sequence number), so retries start over. A cancel arriving during that cleanup still wins.
- UI: the per-track download button reads "Waiting for Wi-Fi"; Downloads page rows add "· Waiting for Wi-Fi" to their detail and the header shows it too; the "Wi-Fi only" checkbox shows only when `isNativeApp()`.

## Comments

**2026-12-15, phone walk:** not testable yet, because the only reachable Server is on local Wi-Fi. Check it against the production Server once it runs P6b. The listener considers it low priority.

**2026-12-18, phone walk:** all four Wi-Fi only rows passed with the signed `v0.2.0` release build against the deployed Server over mobile data (waiting on cellular, resuming on Wi-Fi, turning the setting off, a track aborted when Wi-Fi drops). Walked as part of `docs/release-ci-checklist.md`.
