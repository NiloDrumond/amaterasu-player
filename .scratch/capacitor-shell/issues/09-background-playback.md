# 09: Background playback and lockscreen controls

**What to build:** In the app, playback keeps going with the screen off, with metadata, artwork and transport controls on the lockscreen and in the notification, online and offline. Source: `spec.md`, "Background playback", user stories 27–39.

Wire `@capgo/capacitor-media-session` behind the existing media-session module, keeping its `setActionHandler(options, handler)` call shape; the browser keeps `navigator.mediaSession`. Ask for notification permission the first time playback starts on Android 13+; refusing does not stop playback. A Download's cover goes to the media session as a `data:` URL built from its IndexedDB blob; online covers stay remote URLs with the media token. Try the plugin alone first. Only if a phone test shows it is not enough, add a small local `mediaPlayback` foreground-service plugin in `apps/mobile`; that decision is the human's, from the checklist.

**Blocked by:** 06

**Status:** ready-for-agent

- [ ] The media-session module uses the plugin in the app and `navigator.mediaSession` in the browser, with no plugin code in the browser bundle
- [ ] Notification permission is requested on first playback in the app
- [ ] Offline covers are passed as `data:` URLs
- [ ] `mise run check` is at 0 errors and 0 warnings, the web tests pass, and the debug APK still builds
- [ ] On a phone (human, ticket 10's checklist): 15+ min screen-off with auto-advance, lockscreen online and offline, call, unplug, another media app, permission granted and refused
