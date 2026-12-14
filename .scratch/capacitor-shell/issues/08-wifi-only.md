# 08: Wi-Fi only downloads in the app

**What to build:** In the app, downloads wait for Wi-Fi by default. Source: `spec.md`, "Wi-Fi only", user stories 58–64.

The queue takes a network-kind source as an injected dependency, like `Connectivity`. Only `cellular` holds downloads back; `wifi` and `unknown` allow. Held tracks keep their place and show "Waiting for Wi-Fi" on their rows and on the Downloads page. Joining Wi-Fi or turning the setting off starts them in queue order. A track downloading when the network turns cellular is aborted and requeued at the front, with no retry used and nothing stored. The setting lives in the device settings store, on by default, and is shown on the Downloads page only in the app. In the app the source is backed by `@capacitor/network`; in the browser it always allows.

**Blocked by:** 02, 06

**Status:** ready-for-agent

- [ ] `downloads.test.ts`: each Wi-Fi only case under "Download queue (web, unit)" in the spec's Testing Decisions
- [ ] The setting shows on the Downloads page in the app only
- [ ] `mise run check` is at 0 errors and 0 warnings, the web tests pass, and the debug APK still builds
- [ ] On a phone (human, ticket 10's checklist): waiting on cellular, resuming on Wi-Fi, abort when Wi-Fi drops
