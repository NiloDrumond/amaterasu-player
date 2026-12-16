# 06: Android shell: install, onboard, sign in, stay signed in, stream

**What to build:** A new `apps/mobile` Capacitor 8 project that wraps the `apps/web` static bundle into a debug APK. A listener can install "Amaterasu", give their Server's address, sign in, stay signed in across a force-stop, browse and stream. Source: `spec.md`, "The Android project", "The web bundle inside the app", "Session credential in the app", and user stories 1, 13–18, 65–75, 77.

- `applicationId` `dev.amaterasu.player`, display name "Amaterasu", adaptive launcher icon from the P4 icon set (the mark on a flat theme-colour background).
- Plugins: `@capacitor/filesystem`, `@capacitor/file-transfer`, `@capacitor/preferences`, `@capacitor/network`, `@capgo/capacitor-media-session`. Packages with bun. Permissions `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, `POST_NOTIFICATIONS`.
- mise tasks build the bundle, sync it into the Android project, and assemble a debug APK in one command. Dev builds set `server.cleartext`; release builds do not. The release/dev rule also feeds ticket 04's scheme rule.
- In the app: the "in the app" check from ticket 04 becomes true; `@capacitor/preferences` backs the `CredentialStore` and the device settings store; online/offline comes from `@capacitor/network`; the service worker is not registered; back button goes back a page and leaves the app from the first page; no content under the status or gesture bar.
- The browser bundle must never load a Capacitor plugin (feature-detect at runtime or lazy-load; check the built browser chunks).

On this machine the Android SDK with platforms is at `~/Android/Sdk`; `ANDROID_HOME` points at `/opt/android-sdk`, which only has cmdline-tools. Don't change the user's environment; point the build at the right SDK (e.g. `local.properties`, gitignored) and record what you did.

Downloads still use OPFS in the app until ticket 07; Wi-Fi only is ticket 08; lockscreen and background playback are ticket 09.

**Blocked by:** 01, 04

**Status:** resolved

- [x] The one-command mise task produces a debug APK
- [x] The built browser bundle contains no Capacitor plugin code on the browser path
- [x] The app does not register the service worker; the browser still does
- [x] Preferences-backed `CredentialStore` and settings store, selected at startup in the app only
- [x] In the app with no stored address, any route lands on onboarding
- [x] Generated Android sources and config are committed; build outputs are gitignored
- [x] `mise run check` is at 0 errors and 0 warnings, and the web tests pass
- [x] On a phone (human, recorded in ticket 10's checklist): install, onboarding, sign-in, force-stop, stream

**Note:** every box but the phone one is done; that one goes to ticket 10's checklist, so Status stays `ready-for-agent` until it is walked.

**Done:**
- `apps/mobile`: Capacitor 8.7 (bun), `capacitor.config.ts`, generated `android/` committed. Plugins: the five named plus `@capacitor/app`, needed for the back button. Its default handler goes back in WebView history but does nothing on the first page, so the bundle installs a `backButton` listener (`$lib/native/back-button.ts`): `history.back()`, or `exitApp()` from the first page.
- Build mode: `AMATERASU_MOBILE_MODE` (`development` | anything else = release). `capacitor.config.ts` sets `server.cleartext` and `android.allowMixedContent` only in development. Mixed content is needed as well as cleartext because the page is `https://localhost`. The mise tasks build the web bundle with the same `--mode`, so `buildRules` and the shell agree.
- mise tasks: `mobile:build` (web bundle), `mobile:sync` (+ `cap sync android`), `mobile:apk` (+ `gradlew assembleDebug`, APK at `apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk`). All default to `development`.
- Android SDK: no `local.properties` and no change to the shell config. `mobile:apk` exports `ANDROID_HOME` for Gradle only. It uses `AMATERASU_ANDROID_SDK` if set, else the first of `$ANDROID_HOME`, `$ANDROID_SDK_ROOT`, `~/Android/Sdk` that has `platforms/`, and it unsets `ANDROID_SDK_ROOT` (Gradle refuses two different paths). On this machine that picks `~/Android/Sdk`.
- Icon: adaptive, with the mark from `favicon.svg` as a vector foreground on `#09090B`; legacy and round PNGs from the PWA icons. Splash: the mark on `#09090B`.
- Permissions `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, `POST_NOTIFICATIONS` (checked in the built APK with `aapt2 dump badging`; app id `dev.amaterasu.player`, label "Amaterasu").
- Safe areas: `SystemBars.insetsHandling: 'css'` (Capacitor 8's default, spelled out). The layout already pads with `env(safe-area-inset-*)` under `viewport-fit=cover`. Still to be checked on a phone.
- Web: plugins are read only from the global the shell injects (`capacitorPlugin(name)` in `$lib/platform.ts`), never imported. A production `bun run build` has no `@capacitor/`, `registerPlugin`, `WebPlugin` or `CapacitorStorage` in any chunk. Preferences-backed stores are in `$lib/native/preferences.ts`, selected in `init` before `bootServerAddress()`. The service worker is registered by hand (`serviceWorker.register: false`, `$lib/service-worker/register.ts`), in the browser only.
- Fix: the injected plugin proxy's `addListener` returns `{ remove }` synchronously, not a promise, so the Network source's teardown (`handle.then`) would have thrown in the app. It is now wrapped in `Promise.resolve`, with a test.

## Comments

**2026-12-15, phone walk:** install, onboarding, sign-in, force-stop, streaming, safe areas and the back button all passed. The walk found dev builds could not load `http://` covers or audio from a LAN Server: the WebView blocks mixed-content `<img>`/`<audio>` even with `allowMixedContent`. Fixed in 4fcb4b9: dev builds serve from `http://localhost`, and the dev Server needs `CORS_ALLOWED_ORIGINS=http://localhost`. The visualizer wasn't checked, because it is hidden on mobile screens.
