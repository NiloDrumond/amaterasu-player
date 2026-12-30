# Capacitor Shell Verification Checklist

The phone walk for `.scratch/capacitor-shell/` (ticket 10). Spec:
`.scratch/capacitor-shell/spec.md`, "Testing Decisions". The unit tests cover
the server-address module, the download queue (profile, Wi-Fi only, retries),
the `MemoryBlobStore` contract, orphan reconciliation and the client logger.
`CapacitorBlobStore`, the preferences-backed stores, the shell, permissions and
background playback have no unit tests. Only this walk, on a real Android
phone, shows them working.

It also closes the open phone box of tickets 06, 07, 08 and 09, and settles
the questions their implementers could not answer at a desk. Those are marked
**Open question** below.

A row is ticked once it has been **seen on a phone**, with the debug APK built
from the tree being walked. Write what was seen under each row: what you did,
what the phone showed, and anything odd. A row that fails stays open with a
note, and the bug goes in a new ticket.

## Walk record

Fill in before starting:

- **Date:**
- **Walked by:**
- **Tree:** commit `…` on branch `…`
- **Phone:** model, Android version
- **Server:** address, version, and whether it was the deployed Server or a
  local one on the LAN
- **Account:**
- **Battery settings:** left at the phone's defaults? (yes/no; if no, what
  changed)

## Build and install

```sh
# From the repo root. Builds the web bundle with --mode development, syncs it
# and the plugins into apps/mobile/android, and assembles the debug APK.
mise run mobile:apk

# Phone connected over USB with USB debugging on (adb devices lists it).
adb install -r apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

- `mise run mobile:apk` defaults to `AMATERASU_MOBILE_MODE=development`. Only a
  development bundle accepts a LAN `http://` Server address: the scheme rule
  (`buildRules.allowHttp`) and the shell's `server.cleartext` and scheme both
  follow the mode. A development build serves the app from `http://localhost`
  (a release build from `https://localhost`), because the WebView blocks
  `http://` covers and audio on an `https` page even with
  `allowMixedContent`. Start the LAN Server with
  `SERVER_HOST=0.0.0.0 CORS_ALLOWED_ORIGINS=http://localhost` so it is
  reachable and allows the dev origin. A bundle built for production refuses
  `http://`, which is the release-build row below.
- For the release-build row, build once with
  `AMATERASU_MOBILE_MODE=production mise run mobile:apk`, install it the same
  way, and rebuild the development APK afterwards.
- A Gradle release build (`./gradlew assembleRelease`, any `*Release` task)
  checks the synced `capacitor.config.json` first and fails if the project was
  last synced in development mode (`server.cleartext` set, or a scheme other
  than `https`), so a dev sync cannot ship as a release. Re-sync with
  `AMATERASU_MOBILE_MODE=production` before a release build. Signing and CI
  are P6c.
- `-r` keeps the app's data (address, session, Downloads). For a fresh start,
  `adb uninstall dev.amaterasu.player` first.
- The debug APK's WebView can be inspected from the desktop at
  `chrome://inspect` (Remote devices). Its console is the easiest way to read
  `navigator.storage.persisted()`, IndexedDB and the network requests.
- `adb logcat` shows the native side (file transfer, media session,
  permission plugin).

## Install

- [ ] The app installs, and the launcher shows **"Amaterasu"** with the
      adaptive icon (the mark on a dark flat background), with no white square
      or default Android icon. The splash shows the mark on the dark
      background.

## Onboarding (tickets 04 and 06)

From a fresh install, so no address is stored.

- [ ] Any route lands on onboarding (the address screen).
- [ ] A typo (for example `amaterasu.exmaple`) gives "can't reach", mentioning
      an old Server.
- [ ] A site that is not an Amaterasu Server (any `https` site) gives "isn't
      an Amaterasu Server".
- [ ] An `http://` address in a **release** build (`AMATERASU_MOBILE_MODE=production`)
      is refused with the "needs `https`" message.
- [ ] An `http://` LAN address in a **development** build is accepted (the
      `--mode development` bundle that `mise run mobile:apk` builds by
      default).
- [ ] A Server older than the minimum (`0.2.0`) warns, naming both versions,
      and "Continue anyway" goes on. (Until a release tag contains P6a, branch
      builds look too old and show this warning: expected.)
- [ ] A good address stores it and lands on sign-in, showing the address and
      "Change server".

## Sign-in and staying signed in (ticket 06)

- [ ] Sign-in works and lands on the home page.
- [ ] Force-stop the app (Settings → Apps → Amaterasu → Force stop), reopen:
      still signed in, same address.
- [ ] Swipe the app away from recents and reopen: still signed in.

## Change server (ticket 04)

- [ ] To the **same** Server at another address (for example its LAN IP vs
      its hostname): goes straight to sign-in with the new address; Downloads
      are kept.
- [ ] To a **different** Server, **Cancel**: the confirmation shows the
      Downloads and Outbox counts; cancelling leaves the address, session and
      Downloads as they were.
- [ ] To a different Server, **Confirm**: Downloads, Outbox and session are
      cleared, the new address is stored, and sign-in shows it. (Switch back
      afterwards for the rest of the walk.)

## Browsing and streaming (ticket 06)

- [ ] Home, albums, artists and an album page load, with covers.
- [ ] A track streams **with sound**, through the phone speaker and through
      headphones.
- [ ] The playing row's visualizer moves.
- [ ] Seeking with the bar's slider jumps and keeps playing.

## Shell behaviour (ticket 06)

- [ ] **Safe areas:** nothing sits under the status bar or the gesture /
      navigation bar, in portrait and landscape, on every page (including the
      player bar and dialogs). Note whether the phone uses gestures or the
      three-button bar.
- [ ] **Back button:** goes back one page; on the first page it leaves the
      app (no blank page, no crash). Try it with a dialog open too.
- [ ] The service worker is **not** registered in the app
      (`chrome://inspect` → console: `await navigator.serviceWorker.getRegistrations()`
      is `[]`).

## Background playback (ticket 09)

On the phone's **default battery settings** (no "unrestricted" exemption for
the app).

- [ ] Start an album, turn the screen off, and leave it for **15 minutes or
      more**. Playback continues and auto-advances across several tracks.
      Note the time and the track it reached.
- [ ] **Open question: was the media-session plugin alone enough?** The app
      relies only on `@capgo/capacitor-media-session`'s own
      `MediaSessionService` (a `mediaPlayback` foreground service). If playback
      stops or the app is killed with the screen off, record when, and that is
      the signal to add the fallback foreground-service plugin in
      `apps/mobile`. Answer: yes / no, with details.

## Lockscreen and notification (ticket 09)

- [ ] **Online:** title, artist, album and cover show on the lockscreen and in
      the notification shade. Play/pause, next and previous work from both.
- [ ] **Offline:** with a Downloaded album and the phone in airplane mode, the
      same, with the Download's own cover (sent as a base64 `data:` URL).
- [ ] **Open question: large offline covers.** Use an album whose cover is
      large (several MB, high resolution). Does the artwork show, and does
      anything slow down or fail (`adb logcat`)?
- [ ] **Open question: online covers after a media-token refresh.** Covers in
      the app get a new tokened URL each time the media token refreshes. Keep
      playing online past a refresh (or force one by signing out and in), then
      change track: does the new artwork still load on the lockscreen?
- [ ] **Open question: seek buttons.** If the lockscreen or notification shows
      seek-back / seek-forward buttons, does each jump **10 s**? Does the
      lockscreen's scrubber (if shown) seek to the right place?
- [ ] **Open question: the notification at launch.** Pause a track, force-stop
      the app and reopen it: the paused track is restored. Does a media
      notification appear straight away, before anything is played? Record
      whether it does and whether that is acceptable.
- [ ] Stopping playback (nothing loaded) removes the notification.

## Interruptions (ticket 09)

- [ ] **A phone call** while playing: playback pauses (or ducks) during the
      call and the app is in a sane state afterwards. Record whether it
      resumes by itself.
- [ ] **Unplugging headphones** (wired or Bluetooth disconnect) while playing:
      playback pauses rather than carrying on through the speaker.
- [ ] **Another media app** (YouTube, Spotify, etc.) starts playing: Amaterasu
      pauses, and its notification controls still work afterwards.

## Notification permission (ticket 09)

On Android 13 or newer, from a fresh install. Asked the first time playback
starts in a launch; refusing must not stop playback.

- [ ] **Granted:** the prompt appears on first playback; after allowing, the
      notification and lockscreen controls appear.
- [ ] **Open question: does the prompt make audio stutter?** Listen as the
      prompt opens and as it is answered.
- [ ] **Refused** (reinstall, then "Don't allow"): playback carries on, and
      the prompt is not shown again on later playback or launches.
- [ ] **Open question: do controls still appear after a refusal?** With the
      permission refused, are there lockscreen controls, a notification, or
      neither? Does screen-off playback still last (repeat the 15-minute check
      briefly)?
- [ ] **Open question: does tapping outside the dialog count as a final
      refusal?** Reinstall, start playback, dismiss the prompt by tapping
      outside it. Is it asked again on the next launch, or never again?
      (The plugin only prompts while Android reports the permission as never
      answered.)

## Downloads (tickets 01 and 07)

- [ ] **An album with `mp3-320`** (the default profile on the Downloads
      page): every track reaches "Downloaded", and the Downloads page lists
      the album with its size.
- [ ] **Offline playback with seeking:** in airplane mode, the album plays,
      seeks to unbuffered positions, and auto-advances (files are served by
      `convertFileSrc`).
- [ ] **A profile change:** switch the profile (for example to `Opus 128`),
      download another album: its records show the new profile, and the first
      album's records are unchanged.
- [ ] **A group resumed:** start an album, cancel or interrupt it part-way
      (for example force-stop), then download the album again: only the
      missing tracks are fetched, with the current profile.

## Wi-Fi only (ticket 08)

The "Wi-Fi only" checkbox is on the Downloads page, in the app only, on by
default.

- [x] **Waiting on cellular:** with Wi-Fi off and mobile data on, start a
      download. Nothing is fetched; the track rows show "Waiting for Wi-Fi",
      and so does the Downloads page.
- [x] **Resuming on Wi-Fi:** turn Wi-Fi on. The waiting tracks start in queue
      order.
- [x] **Turning the setting off** on cellular starts them too.
- [x] **A track aborted when Wi-Fi drops:** start a large album on Wi-Fi,
      turn Wi-Fi off mid-track (mobile data on). The running track is
      aborted, shows "Waiting for Wi-Fi", stores nothing, and restarts from
      the beginning when Wi-Fi comes back, with no retry used.
      *Walked 2026-12-18 with the signed `v0.2.0` release build against the
      deployed Server over mobile data, not a `mise run mobile:apk` debug
      build on the LAN; see `docs/release-ci-checklist.md`.*

## Cancel and failures (ticket 07)

- [ ] **A cancelled download:** cancel a track (or an album) mid-transfer. It
      leaves the queue and stores nothing.
- [ ] **Open question: the transfer keeps running.** The plugin cannot cancel
      a native transfer. After a cancel, the transfer runs to its end in the
      background and its `.part` temp file is deleted then. Check with
      `adb shell run-as dev.amaterasu.player ls -la files/downloads` that the
      `.part` file disappears once the transfer would have finished, and that
      nothing is left under the track's name.
- [ ] **Open question: a requeue while the old transfer still runs.** Cancel a
      track and download it again at once. Its progress bar can jump, because
      both transfers report progress under the same URL. Record whether it
      does, and that the track still ends "Downloaded" and plays.
- [ ] **A full-storage failure:** fill the phone until a download cannot fit
      (for example a large file pushed with `adb push`), then download.
      The track fails with a storage error.
- [ ] **Open question: does a full disk show up as "No space left"?** The
      store classifies a failure as storage only when the plugin's message
      contains `ENOSPC` or "No space left". If it does not, the failure is
      treated as a network failure: retried three times, then failed. Record
      which happened, and the error text from `adb logcat` or the WebView
      console.

## Usage and clear-all (ticket 07)

- [ ] The Downloads page's usage matches the files on disk (compare with
      `adb shell run-as dev.amaterasu.player du -sh files/downloads`).
- [ ] **Clear all** asks first, then removes every Download; usage goes to
      zero and `files/downloads` is empty (temp files included).

## Offline launch and the Outbox

- [ ] **Offline cold launch:** force-stop, turn on airplane mode, open the
      app. It starts (no blank page, no sign-out), shows it is offline, and
      Downloads play.
- [ ] **Outbox replay:** still offline, scrobble (seek past half a Downloaded
      track) and favourite a track. Turn airplane mode off. Both reach the
      Server (the play and the favourite appear on another device or in the
      browser).

## App update

- [x] Change something visible in the web bundle (or build from a newer
      commit), `mise run mobile:apk`, `adb install -r` over the installed app.
      The app shows the **new** bundle at once, with the address, session
      and Downloads kept.
      *Walked 2026-12-18 with a locally built signed APK installed over the
      `v0.2.0` release, not a `mise run mobile:apk` debug build; see
      `docs/release-ci-checklist.md`.*

## Client logs (ticket 05)

- [ ] Client logs reach the Server: with the WebView console, run something
      that logs a warning or error (or trigger a failing action), and check
      the Server's log (or Loki at `/admin/logs` if the Server has
      `LOKI_URL`). The entries carry the signed-in user.
- [ ] **Open question: logs when the app goes to the background.** Press Home
      right after something is logged. The unload flush posts with `fetch`,
      `keepalive` and the bearer header (`sendBeacon` cannot carry headers).
      Do those last entries arrive?

## Storage persistence and orphan reconciliation

- [ ] **`navigator.storage.persisted()` in the installed app** (WebView
      console). In a browser on `localhost` it was `false` even after a 545 MB
      download. Record the value. (In the app the files live in
      `Directory.Data`, so this matters for the IndexedDB records, not the
      bytes.)
- [ ] **Orphan reconciliation:** with some Downloads on the phone, clear the
      WebView's IndexedDB only (WebView console:
      `indexedDB.databases()` then `indexedDB.deleteDatabase(name)` for the
      offline database), leaving the files. Reopen the app: the files under
      `files/downloads` are deleted at launch, and usage shows zero.

## The browser deployment

- [ ] The browser deployment is unchanged apart from the profile setting:
      in a desktop browser against the same Server, cookie sign-in, browsing,
      streaming and a download (OPFS) work; the Downloads page shows the
      profile picker but **no** Wi-Fi only checkbox; there is no onboarding
      screen.

## Results to carry back

- Was the media-session plugin alone enough? **…**
- Does a full disk surface as `ENOSPC` / "No space left"? **…**
- Notification at launch with a restored paused track: **…**
- Tickets whose phone box can be ticked: 06 / 07 / 08 / 09: **…**
- New tickets opened: **…**
