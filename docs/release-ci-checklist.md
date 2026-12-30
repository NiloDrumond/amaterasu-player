# Release CI Verification Checklist

The by-hand walk for `.scratch/release-ci/` (ticket 07). Spec:
`.scratch/release-ci/spec.md`, "Testing Decisions" and "Prerequisite". The
unit tests (`apps/mobile/scripts/release-identity.test.ts`) cover the release
identity: kinds, application ids, names, version names and codes, and the
refused tags. The workflow, the signing, the GitHub Releases, the release key
wizard and the installs on a phone have no tests. Only this walk shows them
working.

It also carries over the two checks P6b could not finish on a LAN (user
stories 35 and 36):

- **Wi-Fi only** against the deployed Server with a signed build, which
  closes `.scratch/capacitor-shell/issues/08-wifi-only.md` (its open phone
  box) and the "Wi-Fi only (ticket 08)" rows of
  `docs/capacitor-shell-checklist.md`.
- **Updating the app over an older release**, which closes the "App update"
  row of `docs/capacitor-shell-checklist.md` (the app shows the **new**
  bundle at once, with the address, session and Downloads kept).

A row is ticked once it has been **seen**: on GitHub (the workflow run, the
release page) or on a phone, with the APK the workflow built, never a local
build. Write what was seen under each row: what you did, what GitHub or the
phone showed, and anything odd. A row that fails stays open with a note, and
the bug goes in a new ticket.

## Names used below

| What | Name |
| --- | --- |
| Workflow | `Android APK` (`.github/workflows/android-apk.yml`) |
| Jobs | `Build APK` (`apk`), `Publish nightly` (`publish-nightly`), `Publish release` (`publish-release`) |
| Docker workflow | `Publish Docker image` (`.github/workflows/docker-publish.yml`) |
| Pull request artifact | `amaterasu-<versionName>-debug` (a zip holding `app-debug.apk`) |
| Nightly pre-release | tag and release `nightly`, single asset `amaterasu-nightly.apk` |
| Release asset | `amaterasu-<version>.apk` on the `v<version>` release, e.g. `amaterasu-0.2.0.apk` |
| Release app | `dev.amaterasu.player`, "Amaterasu", `versionCode` `major*1000000 + minor*1000 + patch` (`v0.2.0` is `2000`) |
| Nightly app | `dev.amaterasu.player.nightly`, "Amaterasu Nightly", `versionCode` = run number, `versionName` `<base>-nightly.<run>+g<hash>` |
| Key wizard | `apps/mobile/scripts/release-key-wizard.sh` |
| Signing secrets | `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` |

## Walk record

Fill in before starting:

- **Date:** 2026-12-18
- **Walked by:** Nilo Drumond (maintainer)
- **Merge commit on `main`:** `9bb57d9` ("Mobile (#3)", a squash merge of `mobile` at `c9e5110`)
- **`v0.2.0` commit:** `9bb57d9`, and the later release tag used: none. The upgrade over `v0.2.0` was walked with a locally built signed APK instead of a `v0.2.1` release.
- **Phone:** not recorded
- **Deployed Server:** not recorded; it reports `0.2.0` from `GET /api/server` (the image from the `v0.2.0` tag)
- **Account:** not recorded
- **Key fingerprint (SHA-256)** shown by the wizard: `f21c1d4cd9c5ced722669821121192c37e36f48ac9de1742a02276168236c3f3` (read by `apksigner` from `amaterasu-0.2.0.apk`, signer `CN=Amaterasu`)

## Tools

```sh
# Downloads (all from the repo root, gh signed in to the GitHub repository).
gh run list --workflow android-apk.yml --limit 5
gh run download <run-id> --dir /tmp/pr-apk                 # pull request artifact
gh release download nightly --pattern 'amaterasu-nightly.apk' --dir /tmp/nightly --clobber
gh release download v0.2.0 --pattern 'amaterasu-0.2.0.apk' --dir /tmp/release --clobber

# What an APK is: package, versionCode, versionName, label.
"$ANDROID_HOME"/build-tools/35.0.0/aapt2 dump badging <apk> | grep -E "^package|application-label:"

# Who signed it: compare the SHA-256 with the wizard's fingerprint.
"$ANDROID_HOME"/build-tools/35.0.0/apksigner verify --print-certs <apk>

# Install, keeping data (-r), and what the phone holds.
adb install -r <apk>
adb shell pm list packages | grep amaterasu
adb shell dumpsys package dev.amaterasu.player | grep -E "versionCode|versionName"
adb shell dumpsys package dev.amaterasu.player.nightly | grep -E "versionCode|versionName"
```

- Installing from the phone instead works too: open the release page in the
  phone's browser, download the asset, and allow the browser to install
  unknown apps when Android asks. Do this at least once (the release row
  below), since that is how a listener installs.
- The release and nightly APKs are release builds: their WebView cannot be
  inspected from `chrome://inspect`. Use `adb logcat` for the native side.
- **Remove any P6b debug install first:** `adb uninstall dev.amaterasu.player`.
  It is signed with the debug key, so a signed release cannot install over it
  (`INSTALL_FAILED_UPDATE_INCOMPATIBLE`). This loses its Downloads, which is
  expected and happens only once.

## Prerequisites, in order

### 1. Merge `mobile` into `main`

Through a pull request, so the pull request row below is walked on it:

```sh
gh pr create --base main --head mobile --title "P6a, P6b and P6c: the Android app"
```

- Merge it once `Build APK` is green (merge commit or squash, as usual).
- The merge's push to `main` starts `Android APK` with the nightly identity.
  If the wizard has not run yet, `Build APK` fails at **Assemble signed
  release APK** with "A signed build needs these repository secrets, which
  are missing: ANDROID_KEYSTORE_BASE64 ANDROID_KEYSTORE_PASSWORD
  ANDROID_KEY_ALIAS ANDROID_KEY_PASSWORD. Run
  apps/mobile/scripts/release-key-wizard.sh." That is expected (spec user
  story 23): record it, and re-run that run after step 2
  (`gh run rerun <run-id>`). Nothing is published by the failed run.
- The same push builds a `Publish Docker image` for `main` (`latest`), whose
  Server reports `0.2.0+g<hash>` until the tag exists.

### 2. Run the release key wizard for real

```sh
apps/mobile/scripts/release-key-wizard.sh
```

Needs `keytool` (a JDK, 21 as CI uses), `base64`, and `gh` signed in with
rights to set repository secrets. Its five stages: check the tools and the
existing secrets, choose the keystore path (default `~/amaterasu-release.jks`)
and alias (default `amaterasu`), create the keystore, back it up, set the
secrets. See the wizard row below for what to check as it runs.

### 3. Tag `v0.2.0`

On the `main` commit whose nightly is green:

```sh
git fetch origin && git checkout main && git pull
git tag v0.2.0
git push origin v0.2.0
```

This starts `Android APK` (`Build APK`, then `Publish release`) and
`Publish Docker image` for `0.2.0`.

### 4. Deploy the `0.2.0` Server

Move the deployed Server to the `0.2.0` image (pull and restart the way it is
deployed), then check `GET /api/server` reports `0.2.0`. The release-app, the
no-warning and the Wi-Fi only rows need it.

## Pull request build

On the pull request from prerequisite 1.

- [x] The pull request's `Android APK` run is green and its `Build APK` job
      ran **Assemble debug APK**, not the signed step. The run's summary
      lists an artifact named `amaterasu-<versionName>-debug`, where
      `versionName` is `<base>-nightly.<run>+g<hash>`.
- [x] The artifact's `app-debug.apk` installs on a phone
      (`gh run download <run-id>`, then `adb install -r`), shows
      **"Amaterasu"** in the launcher, and opens on onboarding. `aapt2` shows
      package `dev.amaterasu.player` and the run number as `versionCode`.
      Uninstall it afterwards (`adb uninstall dev.amaterasu.player`): it is
      debug-signed, so the release could not install over it.

## Release key wizard

- [x] The wizard creates the keystore at the chosen path, shows the key's
      SHA-256 fingerprint (copy it into the walk record), and will not go on
      to the secrets until "Have you backed up the keystore, its password and
      the alias?" is answered yes.
- [x] The backup exists outside GitHub: the keystore file, its password and
      the alias (for example a password manager entry with the file attached,
      plus an offline copy). Record where, not the values.
- [x] `gh secret list` shows the four signing secrets.
- [x] `git status` shows no keystore in the repository (`*.jks` and
      `*.keystore` are git-ignored).
- [x] **Refusing to overwrite:** run the wizard again. Stage 1 warns that the
      four secrets already exist and stops on "Replace them with the key this
      wizard sets?" Answer no: it stops with "nothing was changed". (Do not
      answer yes: that would replace the release key.)

## Nightly

After prerequisite 2, with the re-run (or a new push to `main`) green.

- [x] The run's `Publish nightly` job is green. The repository's releases
      show one **pre-release** named "Nightly `<versionName>`", tag
      `nightly`, pointing at the built commit, with exactly one asset,
      `amaterasu-nightly.apk`. It is not marked "Latest".
- [x] `aapt2` on `amaterasu-nightly.apk`: package
      `dev.amaterasu.player.nightly`, label "Amaterasu Nightly",
      `versionCode` the run number, `versionName`
      `0.2.0-nightly.<run>+g<hash>` (the hash of the built commit).
      `apksigner` shows the wizard's SHA-256 fingerprint.
- [x] No `Publish Docker image` run and no `Android APK` release build was
      started by the `nightly` tag (`gh run list` shows none for it).
- [x] **Workflow-touching commits:** this is the first nightly built from a
      commit that changes `.github/workflows/` (the merge brings in
      `android-apk.yml`). GitHub may refuse to move or create the `nightly`
      tag with `GITHUB_TOKEN` there, because the token lacks the `workflows`
      permission: `Publish nightly` then fails on the tag step (`PATCH` or
      `POST git/refs`), with a message about workflow permissions. Watch for
      it and record the outcome below, with the error text if it failed.

## The `v0.2.0` release

After prerequisite 3.

- [x] The tag's `Android APK` run is green, with `Publish release` run and
      `Publish nightly` skipped. The `v0.2.0` GitHub Release exists (titled
      "Amaterasu 0.2.0" unless one was made by hand first) with the asset
      `amaterasu-0.2.0.apk`.
- [x] `aapt2` on `amaterasu-0.2.0.apk`: package `dev.amaterasu.player`, label
      "Amaterasu", `versionCode` `2000`, `versionName` `0.2.0`. `apksigner`
      shows the wizard's fingerprint, the same as the nightly's.
- [x] The tag's `Publish Docker image` run is green and the image is on
      Docker Hub as `nilodrumond/amaterasu-player:0.2.0` (and `0.2`).
      A container from it reports `0.2.0` at `GET /api/server` (prerequisite
      4 shows this on the deployed Server).

## Release app on a phone

- [x] `amaterasu-0.2.0.apk`, downloaded **in the phone's browser** from the
      release page, installs. The launcher shows **"Amaterasu"**; Settings →
      Apps → Amaterasu shows version `0.2.0`.
- [x] **No too-old warning:** onboarding with the deployed `0.2.0` Server's
      `https://` address goes straight to sign-in, with no "older than the
      minimum" warning. Sign in, browse, and stream a track with sound.

## Nightly next to the release app

With the release app installed and signed in from the rows above.

- [x] `amaterasu-nightly.apk` installs **next to** the release app:
      `adb shell pm list packages | grep amaterasu` lists both
      `dev.amaterasu.player` and `dev.amaterasu.player.nightly`, and the
      launcher shows both "Amaterasu" and "Amaterasu Nightly".
- [x] **Its own data:** the nightly opens on onboarding (no stored address,
      no session), and its Downloads page is empty while the release app
      keeps its own. Onboard the nightly against the same Server: no too-old
      warning (its base version is `0.2.0`). Download a track in one app: it
      does not appear in the other.

## A second nightly upgrades the first

*Not walked: skipped by the maintainer for now (2026-12-18). Only the
maintainer uses the nightly so far.*

- [ ] Start another nightly: push any commit to `main` (ticking this file is
      enough) or `gh workflow run android-apk.yml --ref main`. The `nightly`
      release now points at the new commit, still has exactly one
      `amaterasu-nightly.apk`, and its title carries the new run number.
- [ ] The new `amaterasu-nightly.apk` installs **over** the first
      (`adb install -r`, or from the phone's browser), with no uninstall.
      `dumpsys package dev.amaterasu.player.nightly` shows the higher
      `versionCode`. The nightly's address, session and Downloads are kept,
      and the release app is untouched.

## A later release installs over `v0.2.0` (closes P6b's app-update row)

Needs a second release, for example `v0.2.1`, tagged on a `main` commit that
changes **something visible** in the web bundle since `v0.2.0` (check with
`git diff --stat v0.2.0 <commit> -- apps/web/src`; if nothing visible changed,
land a small visible change first). Tagging it also publishes the `0.2.1`
Docker image, which is fine.

Before installing, in the `v0.2.0` release app: stay signed in, Download an
album, and note the Downloads page's count and size.

*Walked with a locally built signed APK in place of a `v0.2.1` release;
no `v0.2.1` tag was made.*

- [x] `amaterasu-0.2.1.apk` (from the `v0.2.1` release) installs **over**
      `v0.2.0` without an uninstall and without Android calling it a
      downgrade or a conflicting app. Settings → Apps → Amaterasu shows
      `0.2.1`; `dumpsys` shows `versionCode` `2001`.
- [x] On the first launch after the update, the app shows the **new** bundle
      at once (the visible change is there, no second launch needed), with
      the Server address, the session and the Downloads (same count and
      size, and they play offline) kept. This is the "App update" row of
      `docs/capacitor-shell-checklist.md`.

## Wi-Fi only against the deployed Server (closes P6b ticket 08)

With the signed release app (`v0.2.1` or `v0.2.0`) signed in to the deployed
Server, which is reachable over mobile data. The "Wi-Fi only" checkbox is on
the Downloads page, on by default. These are the four rows of "Wi-Fi only
(ticket 08)" in `docs/capacitor-shell-checklist.md`.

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

## Results to carry back

Once walked:

- In `.scratch/capacitor-shell/issues/08-wifi-only.md`: tick the phone box,
  add a dated comment pointing at this walk, and set its status to `done`
  if all four Wi-Fi only rows passed.
- In `docs/capacitor-shell-checklist.md`: tick the four "Wi-Fi only (ticket
  08)" rows and the "App update" row, each with a note that it was walked
  with the signed build in `docs/release-ci-checklist.md` (and how it
  differed from the row's `mise run mobile:apk` wording).
- In `.scratch/release-ci/issues/07-release-ci-checklist.md`: tick the two
  human boxes.

Record here:

- Did the first push to `main` fail on the missing secrets as expected? **Yes.** Re-runs kept failing until the wizard was run with `gh` signed in as the repository owner; a work token in `GITHUB_TOKEN` had kept the secrets from being set.
- Did GitHub refuse to move the `nightly` tag to the workflow-touching
  commit (missing `workflows` permission)? **No.** `Publish nightly` was green.
- Key fingerprint matches across nightly and release APKs? **Yes.**
- Ticket 08 closed? **Yes**, all four Wi-Fi only rows passed.
- P6b's app-update row closed? **Yes**, walked with a locally built signed APK over `v0.2.0`.
- **Incident:** on 2026-12-18 the Codeberg push mirror synced over GitHub. It reset `main` to `be810e0`, deleted `mobile`, `nightly` and `v0.2.0`, and turned both releases into drafts. The refs were pushed back, both releases were published again by hand, and the mirror was removed. The workflow never clears a release's draft flag.
- New tickets opened: **…**
