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

**Status:** ready-for-agent

- [ ] The one-command mise task produces a debug APK
- [ ] The built browser bundle contains no Capacitor plugin code on the browser path
- [ ] The app does not register the service worker; the browser still does
- [ ] Preferences-backed `CredentialStore` and settings store, selected at startup in the app only
- [ ] In the app with no stored address, any route lands on onboarding
- [ ] Generated Android sources and config are committed; build outputs are gitignored
- [ ] `mise run check` is at 0 errors and 0 warnings, and the web tests pass
- [ ] On a phone (human, recorded in ticket 10's checklist): install, onboarding, sign-in, force-stop, stream
