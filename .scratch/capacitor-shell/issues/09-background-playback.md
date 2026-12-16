# 09: Background playback and lockscreen controls

**What to build:** In the app, playback keeps going with the screen off, with metadata, artwork and transport controls on the lockscreen and in the notification, online and offline. Source: `spec.md`, "Background playback", user stories 27–39.

Wire `@capgo/capacitor-media-session` behind the existing media-session module, keeping its `setActionHandler(options, handler)` call shape; the browser keeps `navigator.mediaSession`. Ask for notification permission the first time playback starts on Android 13+; refusing does not stop playback. A Download's cover goes to the media session as a `data:` URL built from its IndexedDB blob; online covers stay remote URLs with the media token. Try the plugin alone first. Only if a phone test shows it is not enough, add a small local `mediaPlayback` foreground-service plugin in `apps/mobile`; that decision is the human's, from the checklist.

**Blocked by:** 06

**Status:** resolved

- [x] The media-session module uses the plugin in the app and `navigator.mediaSession` in the browser, with no plugin code in the browser bundle
- [x] Notification permission is requested on first playback in the app
- [x] Offline covers are passed as `data:` URLs
- [x] `mise run check` is at 0 errors and 0 warnings, the web tests pass, and the debug APK still builds
- [x] On a phone (human, ticket 10's checklist): 15+ min screen-off with auto-advance, lockscreen online and offline, call, unplug, another media app, permission granted and refused

**Note:** every box but the phone one is done; that one goes to ticket 10's checklist, so Status stays `ready-for-agent` until it is walked.

**Done:**
- Plugin checked against `@capgo/capacitor-media-session` 8.1.12 (Java sources) and its docs. The shell's injected `setActionHandler` is a `RETURN_CALLBACK` method, generated as `(options, callback)`; a null callback gets callback id `-1` (`CALLBACK_ID_DANGLING`), which the plugin treats as no handler, so passing null clears. `seekto` sends `seekTime` in seconds; `seekbackward`/`seekforward` send no offset, so the 10 s default applies. Artwork: the plugin takes the first `src` only; it decodes anything containing `;base64,`, fetches `http*` with a plain `HttpURLConnection` (no headers, so the media token in the query is what authenticates), refuses `blob:`, and cannot read `file:`. A `convertFileSrc` URL (`https://localhost/_capacitor_file_/…`) would be fetched over the network, not from the WebView's server, so the spec's file fallback would not work anyway: `data:` is the only offline route.
- `$lib/player/media-session-target.ts`: the browser and native adapters, split out of the Svelte module. The native one reads the plugin through `capacitorPlugin('MediaSession')` (no more `Capacitor.Plugins` off the global), keeps `setActionHandler({ action }, handler)`, and swallows rejected plugin promises. Unit-tested for the call shape.
- `$lib/offline/resolve-artwork-url.ts`: a stored cover becomes a `data:<type>;base64,…` URL (type defaults to `image/jpeg`), else the server's URL via `mediaUrl`, else null; never rejects. Local first, so a Download's cover is used online too. Unit-tested.
- `media-session.svelte.ts`: in the app, metadata waits until the artwork for the current album has resolved, so the lockscreen never shows the old cover under a new title, and sends a single artwork entry (one copy of the `data:` URL over the bridge); the browser keeps three sized entries and the object URL. Playback state is now `none` when nothing is loaded: before, a second effect overwrote it with `paused`, which in the app would start the plugin's foreground service with an empty notification.
- Notification permission: the media-session plugin never asks for `POST_NOTIFICATIONS`, and the WebView has no Notification API, so `apps/mobile` has a ~50-line local plugin, `NotificationPermissionPlugin` (`request()`), registered in `MainActivity.onCreate`. It resolves `granted` below Android 13, shows the prompt only while Capacitor reports `prompt` (never answered), and otherwise resolves the stored state, so one refusal is final. The web side (`$lib/native/notification-permission.ts`, tested) calls it the first time `isPlaying` turns true in a launch, without waiting on it.
- No foreground-service plugin: the plugin's own `MediaSessionService` (`mediaPlayback`, started on `playing`/`paused`, stopped on `none`) is tried alone, as the spec says.
- A production `bun run build` has no `@capacitor/`, `@capgo/`, `registerPlugin` or `WebPlugin` in any chunk; only the plugin names appear, as strings. `mise run check` is clean, the web tests pass (552), and `mise run mobile:apk` builds with the new class compiled.

## Comments

**2026-12-15, phone walk:** screen-off playback with auto-advance held, so **the media-session plugin alone is enough** and no foreground-service plugin is needed. Lockscreen and notification metadata, artwork and controls, and interruptions (a call, unplugging, another media app) all passed. The notification-permission rows were not checked; the listener judged them low priority for a small audience.
