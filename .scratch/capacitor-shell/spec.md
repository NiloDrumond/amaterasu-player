# Capacitor shell (P6b)

**Status:** ready-for-agent

Builds the P6b section of `docs/android-app-design.md`. Depends on P0 (background-audio spike), P1–P5, and P6a (cross-origin auth, `.scratch/cross-origin-auth/spec.md`), and follows `docs/adr/0002-app-auth-bearer-sessions-and-media-tokens.md`.

## Problem Statement

A listener can reach Amaterasu from a phone browser, but there is no app to install. In the browser, Android's battery policy stops playback two or three minutes after the screen goes off, and the P0 spike showed that no setting a product can reasonably ask for fixes that. The lockscreen shows no controls inside a WebView either, because Android System WebView does not pass `navigator.mediaSession` to the OS.

P6a made the bundle work against a Server on another origin, but only in a browser at `https://localhost`, with the Server's address baked into a dev setting and the session id in local storage. There is no way for a listener to type in their own Server's address, to tell a wrong address from a Server that is down, or to move to a new address without losing their Downloads.

Downloads are also built for the browser: every byte crosses into the page as a stream. In a packaged app that would mean pushing tens of megabytes across the Capacitor bridge per track. Downloads are always fetched at `Original` quality, so an album of FLAC fills a phone, and nothing stops a 2 GB playlist from downloading over mobile data.

## Solution

An installable Android app, "Amaterasu", that wraps the same static bundle as the web deployment.

On first launch it asks for the Server's address. It checks the address before saving it: it says whether the address can't be reached or isn't an Amaterasu Server, and warns without blocking when the Server is older than the app needs. The address is stored with the Server's identity, so a listener can later change to another address of the same Server and keep everything. When they point the app at a different Server, it asks before clearing the Downloads and the Outbox, which mean nothing there.

The session and the address survive restarts in native preferences. Playback keeps going with the screen off on default battery settings, with metadata, artwork and transport controls on the lockscreen and in the notification, including for Downloads played offline.

Downloads are written straight to the app's private storage by a native transfer, without crossing the bridge. They use a download profile, `MP3 320` by default, chosen once for the device. In the app they wait for Wi-Fi by default.

The browser deployment is unchanged apart from the download profile setting, which it shares.

## User Stories

### Install and first launch

1. As a listener, I want to install an Android app called "Amaterasu" with the Amaterasu mark as its icon, so that I can find it on my home screen like any other app.
2. As a listener opening the app for the first time, I want to be asked for my Server's address, so that the app knows where my music is.
3. As a listener, I want to type just `music.example.com`, so that I don't have to know to write `https://`.
4. As a listener who pastes `https://music.example.com/` with a trailing slash, I want it accepted as the same address, so that copy and paste just works.
5. As a listener who types an `http://` address in the release app, I want to be told that the app needs `https`, so that I don't save an address that can never work.
6. As a listener who mistypes the address, I want to be told the app can't reach it, so that I check the spelling or my connection.
7. As a listener who types the address of some other website, I want to be told that it answered but isn't an Amaterasu Server, so that I know the address is wrong rather than the Server being down.
8. As a listener whose Server is older than the app needs, I want a warning that names both versions, so that I know to update the Server, and I still want to be able to continue.
9. As a listener whose Server predates `GET /api/server`, I want the "can't reach it" message to mention that the Server may be too old, so that I am not stuck guessing.
10. As a listener, I want the address checked before it is saved, so that the app never starts against an address it already knows to be wrong.
11. As a listener who has saved an address, I want to land on the sign-in screen, so that I can sign in to that Server.
12. As a listener, I want the app to open straight to the address screen whenever no address is set, whatever screen it would otherwise show, so that I can never end up on a page that has no Server to ask.

### Signing in and staying signed in

13. As a listener, I want to sign in with the same account and password I use in the browser, so that I don't need a second account.
14. As a listener, I want to stay signed in when I close and reopen the app, so that I don't type my password every day.
15. As a listener, I want to stay signed in after Android kills the app in the background, so that reopening it is instant.
16. As a listener who signs out, I want my session forgotten on the device, so that the next person with my phone can't use it.
17. As a listener whose session expired on the Server, I want to be sent to sign in once the app is online, so that I don't see a broken app.
18. As a listener opening the app offline, I want to land in the app with my Downloads, not on a sign-in screen, so that I can listen on a plane.

### Changing server

19. As a listener on the sign-in screen, I want to see which address the app is using, so that I can tell whether I'm about to sign in to the right Server.
20. As a listener, I want a "Change server" link on the sign-in screen, so that I can fix a wrong address or move to a new one.
21. As a listener whose Server moved from a LAN address to a domain, I want the app to recognise it as the same Server, so that my Downloads and Outbox are kept.
22. As a listener moving to the same Server at a new address, I want no confirmation step, so that a routine change is quick.
23. As a listener pointing the app at a different Server, I want to be asked before anything is deleted, and told how many Downloads and Outbox entries will go, so that I don't lose them by accident.
24. As a listener who cancels that confirmation, I want everything left as it was, including the old address, so that cancelling is safe.
25. As a listener who confirms the switch, I want the Downloads, the Outbox, my saved session, the cached account and the saved play queue cleared, so that nothing from the old Server shows up or gets sent to the new one.
26. As a listener who confirms the switch, I want to land on the new Server's sign-in screen, so that I can carry on.

### Playback

27. As a listener, I want music to keep playing with the screen off for as long as my queue lasts, on default battery settings, so that I can listen on a commute.
28. As a listener, I want the next track to start by itself while the phone is locked, so that an album plays through.
29. As a listener, I want the track's title, artist, album and cover on the lockscreen and in the notification, so that I can see what's playing without unlocking.
30. As a listener, I want play, pause, next, previous and a seek bar on the lockscreen and in the notification, so that I can control playback without opening the app.
31. As a listener, I want the lockscreen controls to stay in place between tracks rather than flicker, so that they are usable while a track changes.
32. As a listener, I want the lockscreen to show the cover of a Download I'm playing offline, so that offline listening looks the same as online.
33. As a listener, I want playback to pause for a phone call and resume afterwards, so that I don't miss the call or the music.
34. As a listener, I want playback to pause when I unplug headphones, so that my music doesn't suddenly play out loud.
35. As a listener, I want playback to yield when another app starts playing, so that two apps don't play over each other.
36. As a listener on Android 13 or later, I want to be asked for permission to show notifications when I first play something, so that the playback controls can appear.
37. As a listener who refused notifications, I want playback to keep working while the app is open, so that refusing is not punished more than it has to be.
38. As a listener, I want the visualizer to keep working in the app, so that the app looks like the web player.
39. As a listener, I want seeking to work both in streamed tracks and in Downloads, so that I can skip to the part I want.

### Downloads in the app

40. As a listener, I want downloads in the app to store the file directly on the phone, so that a large album downloads without making the app sluggish.
41. As a listener, I want the progress of each download to keep updating, so that I can see it is working.
42. As a listener, I want an interrupted download to leave nothing half-written behind, so that a track is either fully playable or downloadable again.
43. As a listener, I want cancelling a download to stop it and free its space, so that cancelling actually does something.
44. As a listener, I want a download that fails because the connection dropped to be retried, as in the browser, so that a flaky network doesn't make me start over.
45. As a listener, I want a download that fails because my phone is full to fail at once with that reason, so that I'm not stuck in a retry loop.
46. As a listener, I want space left behind by downloads the app has lost track of to be freed at launch, so that storage the app can't use doesn't fill my phone.
47. As a listener, I want the Downloads page to report the space Downloads use in the app as it does in the browser, so that I can manage my storage.
48. As a listener, I want "clear all" to free all download space in the app, so that I can start over.

### Download profile

49. As a listener, I want new downloads to be `MP3 320` by default, so that an album doesn't take the space of FLAC on my phone.
50. As a listener short on space, I want to choose `Opus 128` instead, so that I can fit more music.
51. As a listener with plenty of space, I want to choose `Original`, so that I get the source file.
52. As a listener, I want the profile to be one setting on the Downloads page, so that I set it once rather than per album.
53. As a listener who changes the profile, I want existing Downloads left as they are, so that changing a setting doesn't silently re-download gigabytes.
54. As a listener resuming a partly downloaded group after changing the profile, I want the remaining tracks to use the new profile, so that the setting means what it says.
55. As a listener, I want the profile remembered on the device across restarts and sign-outs, so that I don't set it again.
56. As a browser listener, I want the same profile setting on the Downloads page, so that PWA downloads also save space.
57. As a listener, I want streaming to stay at `Original`, so that this change doesn't affect what I hear when I stream.

### Wi-Fi only

58. As a listener, I want downloads in the app to happen only on Wi-Fi by default, so that a big playlist doesn't use up my mobile data.
59. As a listener on mobile data, I want queued downloads to show "Waiting for Wi-Fi", so that I know why nothing is happening.
60. As a listener, I want waiting downloads to start by themselves when I join Wi-Fi, so that I don't have to remember to come back.
61. As a listener who leaves Wi-Fi while a track is downloading, I want that track stopped and put back in the queue, so that it neither finishes on mobile data nor counts as failed.
62. As a listener with unlimited data, I want to turn Wi-Fi only off, so that downloads run on any connection.
63. As a listener whose phone can't tell what kind of network it is on, I want downloads to run, so that an unusual network such as Ethernet or a VPN doesn't block them for good.
64. As a browser listener, I want no Wi-Fi only setting, so that I'm not shown a setting the browser can't honour.

### Offline and the Outbox

65. As a listener offline, I want to open the app and browse and play my Downloads, so that the app works with no signal.
66. As a listener, I want plays and favourites I make offline to be sent when the app is back online, as they are in the browser, so that my history is complete.
67. As a listener, I want the app's online/offline state to come from Android, so that the app notices airplane mode at once.

### Device behaviour

68. As a listener, I want the Android back button to go back a page, and to leave the app from the first page, so that the app feels native.
69. As a listener, I want no content hidden under the status bar or the gesture bar, so that every control is reachable.
70. As a listener who updates the app, I want the new version's screens straight away, so that an update is never hidden behind an old cached copy.

### Operators and developers

71. As an operator, I want the app's client logs to reach my Server, so that I can see app errors the way I see browser ones.
72. As a developer, I want one command to build the web bundle, copy it into the Android project and assemble a debug APK, so that trying a change on a phone is routine.
73. As a developer, I want a dev build that accepts a LAN `http://` address, so that I can test against a Server on my desk without a certificate.
74. As a developer, I want the release build to refuse `http://`, so that a release never ships a setting that can only fail.
75. As a developer, I want the web build to carry no native code, so that the browser deployment is not affected by the app.
76. As a developer, I want the server-address logic, the download queue's new behaviour and orphan cleanup tested without a phone, so that regressions surface in `mise run check`.
77. As a maintainer, I want the application id fixed as `dev.amaterasu.player` from the first build, so that installs can always be upgraded.
78. As a maintainer, I want what can only be seen on a phone recorded in a checklist, so that the next release can be checked the same way.

## Implementation Decisions

### The Android project

- A new `apps/mobile` Capacitor project wraps the static bundle `apps/web` builds. It holds no app code of its own beyond configuration, generated Android sources, and, only if needed, the local foreground-service plugin below.
- `applicationId` is `dev.amaterasu.player` and the display name is "Amaterasu". The id can never change once installs exist. The nightly id belongs to P6c.
- Launcher icons are generated from the P4 icon set: an adaptive icon with the existing mark on a flat theme-colour background.
- Plugins: `@capacitor/filesystem`, `@capacitor/file-transfer`, `@capacitor/preferences`, `@capacitor/network` and `@capgo/capacitor-media-session`.
- Capacitor 8, so Node 22 or later. Packages are managed with bun. Building the bundle, syncing it into the Android project, and assembling a debug APK are mise tasks.
- Dev builds set `server.cleartext` so a LAN `http://` Server works. Release builds do not.
- Android permissions: `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK` and `POST_NOTIFICATIONS`, as the P0 spike found.

### The web bundle inside the app

- **Native code stays out of the browser build.** `apps/web` reaches plugins the way it already does for MediaSession and Network: it feature-detects them at runtime, and the browser takes its existing path. Whether a plugin is read from the injected Capacitor global or from its npm package loaded lazily is the implementer's choice, as long as the browser bundle never loads one.
- **In the app** means the Capacitor platform is native. All behaviour below that is "app-only" is gated on this, not on cross-origin mode. A browser at `https://localhost` against another origin, as in the P6a walkthrough, keeps working as it does now.
- **No service worker in the app.** The bundle ships inside the APK, so the service worker adds nothing offline, and its cached shell could serve an old bundle after an app update. The app does not register it. The browser registers it as it does today.
- **Client logs** go to the Server's address in cross-origin mode, carrying the bearer header when a session credential is held. With an empty API base they post to the same-origin endpoint, as today.
- **The P6a dev setting is removed.** The startup override of the API base from a dev-only environment variable goes. The stored Server address replaces it. The browser walkthrough at `https://localhost` then sets its address through the same onboarding screen.

### Server address

A new web module owns the Server address and everything onboarding and "Change server" decide. It is pure: it takes `fetch`, a settings store and the build's rules as inputs.

- **Stored value.** `{ address, instanceId }`, kept in a settings store behind an interface. The app's implementation is backed by `@capacitor/preferences`, and the browser's by local storage, like the P6a credential store.
- **Boot.** Before the first load function runs, the app reads the stored address and sets the API base from it. The SvelteKit client `init` hook is the place, because reading preferences is asynchronous. In the app with no stored address, every route sends the listener to the onboarding route. The browser deployment has no stored address and keeps an empty API base: it never sees onboarding.
- **Normalising.** Surrounding whitespace and trailing slashes are dropped. With no scheme, `https://` is added. A path after the host is kept, so a Server served under a sub-path works.
- **Scheme rule.** Release builds accept only `https://` and reject `http://` before probing, saying that the app needs `https`. Dev builds accept both.
- **Probe.** `GET {address}/api/server` with a timeout. The outcome is one of:
  - `unreachable`: the request failed or timed out. A Server too old to have `GET /api/server` and `https://localhost` in its CORS rules also fails this way in a WebView, so the message says the Server may be too old.
  - `not-amaterasu`: anything answered, but not a JSON body whose `product` is `"amaterasu"` with a string `instanceId`. That includes a 404 and an HTML page.
  - `server`: the `instanceId` and `version`.
- **Too old.** The app holds one minimum Server version, the first release that ships P6a. A Server `version` older than it, compared as semver with build metadata ignored, produces a warning that names both versions and offers to continue. An unparseable version produces no warning.
- **First save.** Only a `server` outcome can be saved. It stores the address with its `instanceId`, sets the API base, and goes to sign-in.
- **Change server.** From the sign-in screen, which shows the current address with a "Change server" link. The new address is probed the same way. Then:
  - Same `instanceId`: the address is replaced and nothing else changes.
  - Different `instanceId`: the listener is asked to confirm, with the number of Downloads and Outbox entries that will go. Cancelling changes nothing. Confirming clears, in this order, the Downloads (the existing clear-all), the Outbox, the session credential, the cached account profile used offline, and the saved player queue. Only then are the new address and `instanceId` stored. A clear that fails part-way leaves the old address in place, so the switch can be tried again.
- **Signing out** behaves as it does today: it keeps the address, the Downloads and the Outbox.

### Session credential in the app

- The P6a `CredentialStore` interface gets an implementation backed by `@capacitor/preferences`, selected at startup in the app. The browser keeps local storage.
- Nothing about when the credential is kept or cleared changes.

### Downloads: `fetchInto`

- **Interface change.** `BlobStore.put(key, stream, onProgress)` becomes `fetchInto(key, url, signal, onProgress)`. The store does the fetch, so in the app the bytes never cross the bridge. The design doc's `headers` argument is dropped: the media token is in the URL `mediaUrl()` builds, and no download needs a header.
- **Contract.** It resolves with the number of bytes stored. It keeps the P5 contract that a failed or aborted call leaves nothing under the key. Rejections are classified so the queue can keep its retry policy without seeing the response:
  - an HTTP status that is not a success, carrying the status
  - a network failure: no response, or the connection dropped part-way through the body
  - a storage failure: the bytes could not be written
  - an abort, when `signal` fired
- **Queue.** The retry policy itself does not change: three retries with backoff, on a network failure or a retryable status, and an immediate failure for anything else, including storage. Only where the classification comes from changes. Abort and retry stay in the queue.
- **`OpfsBlobStore`** does inside `fetchInto` the `fetch` and stream the queue does now.
- **`CapacitorBlobStore`** downloads with `@capacitor/file-transfer` into `Directory.Data` under a temporary name, and renames to the key's file name only when complete. If the plugin cannot cancel a transfer, an aborted call still rejects at once and the temporary file is deleted when the transfer ends. A failure the plugin does not let us classify counts as a network failure, so it is retried and then fails. `getUrl` returns a `Capacitor.convertFileSrc()` URL, which `<audio>` plays with Range support. `usage` and `clear` walk the downloads directory, temporary files included.
- **Which store.** The offline storage factory, the one place the implementations are named, picks `CapacitorBlobStore` in the app and `OpfsBlobStore` in the browser. Metadata stays in IndexedDB in both.

### Orphan reconciliation

- `BlobStore` gains `keys()`, the keys of completed blobs.
- At launch, before the download queue starts, a reconciliation step deletes every blob whose key no `done` download record names. It is written once, above the interface, so it runs in the browser too, where it also removes leftovers.
- `CapacitorBlobStore` also deletes its own leftover temporary files at launch.
- Records whose bytes are missing are left to the existing check, which treats such a track as not downloaded.

### Download profile

- One device setting, `mp3-320` by default, with `opus-128` and `original` as the other choices. It lives in the same device settings store as the address, so it outlives signing out. It is not an Account preference.
- It is shown on the Downloads page in the app and in the browser.
- It applies when a track starts downloading. Each record already carries the profile it was fetched with, so existing Downloads keep theirs and no re-download happens. A resumed group fetches its missing tracks with the current profile, so one group can hold mixed profiles.
- Streaming stays `original`.

### Wi-Fi only

- App-only. A device setting, on by default, shown on the Downloads page only in the app. The browser neither shows nor enforces it.
- The queue gets a network-kind source as an injected dependency, as `Connectivity` has. In the app it is backed by `@capacitor/network`'s connection type. In the browser it always allows.
- Only `cellular` holds downloads back. `wifi` and `unknown` allow them, so an unusual network never blocks them for good. `none` is already offline.
- While held back, queued tracks wait, keep their place, and show "Waiting for Wi-Fi" on their rows and on the Downloads page. Joining Wi-Fi, or turning the setting off, starts them.
- A track downloading when the connection becomes cellular is aborted and put back at the front of the queue. That uses no retry and leaves nothing stored.

### Background playback

- Try `@capgo/capacitor-media-session` alone first. If playback does not last 15 minutes with the screen off on default battery settings, add a small local plugin in `apps/mobile` that holds a `mediaPlayback` foreground service, not a third-party package.
- The app asks for notification permission the first time playback starts, on Android 13 and later. Refusing it does not stop playback.
- The existing media-session module keeps its `setActionHandler(options, handler)` call shape.
- **Offline lockscreen artwork.** The native side cannot fetch a `blob:` URL, so a Download's cover is passed to the media session as a `data:` URL built from its IndexedDB blob. If the plugin rejects that, the cover is written next to the audio and passed as its `convertFileSrc` path. Online covers stay remote URLs carrying the media token.

## Testing Decisions

A good test checks behaviour through a public interface, with expected values taken from this spec rather than worked out the way the code does. These are the seams, agreed before writing:

- **Server address (web, unit).** The new module, against a fake `fetch` and an in-memory settings store, with no Capacitor. It covers:
  - normalising: a bare host gains `https://`, and a trailing slash is dropped
  - the scheme rule: `http://` is refused in a release build and accepted in a dev build
  - the probe: an answer from an Amaterasu Server gives its `instanceId` and version; a thrown fetch or a timeout gives `unreachable`; a 404, an HTML page, and JSON with another `product` give `not-amaterasu`
  - the version: older than the minimum warns, equal or newer does not, build metadata is ignored, and an unparseable version does not warn
  - saving: an `instanceId` is stored with the address
  - changing to the same `instanceId`: the address is replaced and nothing is cleared
  - changing to a different `instanceId`: nothing changes before confirming; confirming clears everything listed and stores the new address last; a failed clear keeps the old address
  - prior art: `session-credential.test.ts` and `auth-service.test.ts` for stores, and `api.test.ts` for a fake `fetch`.
- **Download queue (web, unit).** Extends `downloads.test.ts`, with `MemoryBlobStore` moved to `fetchInto` through an injected `fetch`. Existing retry tests carry over, with classified rejections as their input. New cases:
  - the profile in the download URL, and on the record, is the current setting
  - changing the setting does not touch existing records
  - with Wi-Fi only on and a cellular network, nothing is fetched and tracks show waiting
  - joining Wi-Fi, or turning the setting off, starts them in queue order
  - losing Wi-Fi mid-track aborts it and requeues it with nothing stored and no retry used
  - `unknown` does not hold downloads back
  - Wi-Fi only off downloads on cellular
- **`MemoryBlobStore` contract (web, unit).** Extends `blob-store.test.ts`: `fetchInto` stores the body and reports progress; an HTTP error, a dropped body and an abort leave nothing; and `keys()` lists only completed keys.
- **Orphan reconciliation (web, unit).** Against `MemoryBlobStore` and the memory offline store: blobs with no `done` record go, blobs with one stay, and an empty store is a no-op. Prior art: `offline-library.test.ts`.
- **Client logs (web, unit).** Extends `logger.test.ts`: the batch posts to the Server's address with the bearer header in cross-origin mode, and to the same-origin path with an empty base.

`CapacitorBlobStore`, the preferences-backed stores, the shell, permissions, and background playback have no unit tests, like `OpfsBlobStore` and `IdbOfflineStore`. They are checked on a phone in `docs/capacitor-shell-checklist.md`, in the style of the earlier checklists. The checklist covers:

- install with the right name and icon
- onboarding: a typo, a non-Amaterasu site, an `http://` address in a release build, a too-old Server warning, then a good address
- sign-in, and staying signed in after a force-stop
- Change server to the same Server at another address, then to a different Server, with both cancel and confirm
- browsing, streaming with sound and the visualizer, seeking, and covers
- 15+ minutes of screen-off playback with auto-advance on default battery settings, and whether the media-session plugin alone was enough
- lockscreen and notification metadata, artwork and controls, online and offline
- a phone call, unplugging headphones, and another media app
- the notification permission, granted and refused
- an album downloaded with `mp3-320`, a profile change, and a group resumed
- Wi-Fi only: waiting on cellular, resuming on Wi-Fi, and a track aborted when Wi-Fi drops
- a cancelled download and a full-storage failure
- usage and clear-all
- an offline cold launch, and an Outbox replay
- the back button, and safe areas
- an app update showing the new bundle
- client logs arriving at the Server
- `navigator.storage.persisted()` in the installed app, which was `false` on `localhost` after a 545 MB download, and orphan reconciliation after IndexedDB is cleared with files left behind
- the browser deployment unchanged, apart from the profile setting

## Out of Scope

- Release CI, signing, the keystore, the nightly application id, and version codes. That is P6c.
- iOS, Android Auto, Play Store distribution, and an in-app updater.
- Changing the streaming profile from `original`.
- Converting existing Downloads to a new profile.
- Re-checking the Server's identity at launch. A stored address that later points at a different Server is not detected until the listener uses "Change server".
- Repairing download records whose bytes are missing.
- Pause and resume of single downloads, and byte-range resume, which P5 cut.
- Offline playlist editing, and a full library mirror.
- Any Server change. P6a provides everything P6b needs from the Server.

## Further Notes

- Until a release tag contains P6a, branch builds report the previous tag plus a commit hash, so they look too old and get the warning. The warning does not block, so this is accepted.
- A Server too old for `GET /api/server` usually also lacks `https://localhost` in its CORS rules. A WebView then reports a CORS failure as a network error, so the app cannot tell it apart from an unreachable address. That is why the `unreachable` message mentions an old Server.
- Covers in the app get a new URL each time the media token refreshes, as P6a noted. Downloaded covers are unaffected.
- Every Download on the phone, including those fetched before this spec, stays playable. Records already carry their profile, and none of this requires a re-download. Downloads fetched in a browser stay in that browser's storage, and the app does not see them.
- **Download profile** and **Wi-Fi only** are device settings, not Account preferences. If the term **device setting** settles, it belongs in `GLOSSARY.md`.

## Comments
