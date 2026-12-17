# Release CI (P6c)

**Status:** ready-for-agent

Builds the P6c section of `docs/android-app-design.md`. Depends on P6b (`.scratch/capacitor-shell/spec.md`), whose Android project, mise tasks and Gradle release guard it builds on.

## Problem Statement

The Android app exists, but only as a debug APK built by hand on the maintainer's machine and installed over USB. There is no build a listener can download, no signed build that can be upgraded in place, and nothing that tells a pull request it broke packaging until someone tries to build on a phone.

Every build also carries the same fixed version, so two APKs cannot be told apart and Android cannot order them. The app and the Server image are versioned separately, so a listener cannot tell which app goes with which Server. And until a release tag exists, the Server reports its Cargo version, `0.1.0`, which the app warns is too old.

The checks P6b could not finish on a LAN, Wi-Fi only and updating the app over an older install, need a signed build that talks to the deployed Server.

## Solution

A GitHub Actions workflow builds the app next to the existing Docker workflow, with the same triggers:

- Every pull request builds a debug APK, so a packaging break shows on the pull request.
- Every push to `main` publishes a signed **nightly**, a separate app called "Amaterasu Nightly" that installs next to the release app.
- Every `v*.*.*` tag builds a signed release APK and attaches it to that tag's GitHub Release, so the app and the Server image of one version ship together.

Each build gets a version name and code worked out from the git ref, so a newer build always upgrades an older one of the same kind.

The release key is created once with a guided script. The script makes the off-CI backup part of the procedure and stores the CI secrets.

The first release is `v0.2.0`, the minimum Server version the app already expects, so release apps and Servers built from `main` stop warning that each other is too old.

## User Stories

### Listeners

1. As a listener, I want to download the app from the project's GitHub Releases, so that I can install it without building it myself.
2. As a listener, I want the release APK attached to the same GitHub Release as the Server version it matches, so that I know which app goes with my Server.
3. As a listener, I want a new release to install over my current app, so that I keep my Server address, session, Downloads and Outbox.
4. As a listener, I want every release signed with the same key, so that an update never forces me to uninstall and lose my Downloads.
5. As a listener, I want Android to show me the release's version, such as `0.3.1`, so that I can tell which version I have.
6. As a listener, I want a newer release always to count as newer to Android, so that installing it is an upgrade and never refused as a downgrade.
7. As a listener on a release, I want the app not to warn that my Server is too old when my Server runs the same release, so that the warning only appears when it means something.

### Testers and the maintainer on the nightly

8. As a tester, I want a nightly built from every push to `main`, so that I can try a change the day it lands.
9. As a tester, I want the nightly to install next to the release app, so that trying a nightly never puts my everyday app at risk.
10. As a tester, I want the nightly called "Amaterasu Nightly" on my home screen, so that I don't confuse the two apps.
11. As a tester, I want each nightly to install over the previous nightly, so that I don't uninstall between builds.
12. As a tester, I want one stable place to download the latest nightly, so that I don't hunt through workflow runs.
13. As a tester, I want the nightly's version name to show the release it builds on and the commit, so that I can report exactly what I tested.
14. As a tester, I want the nightly to keep its own Server address, session and Downloads, separate from the release app's, so that testing never changes my everyday app.

### Contributors and pull requests

15. As a contributor, I want every pull request to build the Android app, so that a change that breaks packaging fails on the pull request.
16. As a contributor, I want the pull request's APK available as a workflow artifact, so that a reviewer can install it to check a change.
17. As a contributor, I want a pull request build to need no secrets, so that it works the same for everyone.
18. As a contributor, I want the build to fail if the web bundle fails to build, so that a broken bundle never ships inside an APK.

### The maintainer cutting a release

19. As the maintainer, I want to cut a release by pushing a `vX.Y.Z` tag, as I already do for the Docker image, so that one action ships both.
20. As the maintainer, I want the release build to fail rather than ship if it was synced in development mode, so that a release never accepts `http://` or cleartext.
21. As the maintainer, I want a tag that isn't a plain `X.Y.Z`, or whose minor or patch is 1000 or more, to fail the build with a clear message, so that a version code can never collide or go backwards.
22. As the maintainer, I want the release APK named with its version, so that downloaded files are easy to tell apart.
23. As the maintainer, I want a release build to fail if the signing secrets are missing, so that an unsigned APK is never published as a release.
24. As the maintainer, I want the first release to be `v0.2.0`, so that it meets the minimum Server version the app already holds.
25. As the maintainer, I want Server builds from `main` before the first tag to report `0.2.0` plus the commit, so that the nightly doesn't warn against a `main` Server.

### The release key

26. As the maintainer, I want a guided script that creates the release keystore, so that the one-way step is scripted rather than remembered.
27. As the maintainer, I want the script to make me back up the keystore and its passwords outside CI before it finishes, so that losing CI never means losing the key.
28. As the maintainer, I want the script to store the four signing secrets in the GitHub repository, so that I don't copy values by hand.
29. As the maintainer, I want the script to refuse to overwrite an existing keystore or secrets without an explicit confirmation, so that I can't replace the release key by accident.
30. As the maintainer, I want the keystore file never committed, so that the key doesn't leak through the repository.

### Developers building locally

31. As a developer, I want a local `mise run mobile:apk` to keep working as it does now, with no CI variables set, so that P6b's phone loop is unchanged.
32. As a developer, I want a local build to keep the fixed development version unless I pass a version, so that local APKs don't pretend to be releases.
33. As a developer, I want the version logic tested without CI, so that a mistake in version codes surfaces in `mise run check` and the web tests rather than after a release.
34. As a developer, I want the workflow's Gradle and Bun downloads cached, so that pull request builds stay quick.

### Checks carried over from P6b

35. As the maintainer, I want the Wi-Fi only behaviour checked against the deployed Server with a signed build, so that P6b ticket 08 can close.
36. As the maintainer, I want updating the app over an older release checked on a phone, so that the "new screens straight away" row of the P6b checklist can close.

## Implementation Decisions

### Release identity

- A single pure module, the **release identity**, decides everything that differs between builds. Its inputs are the git ref, the workflow run number, the last release tag reachable from the commit (if any), the Cargo version of the Server, and the commit's short hash. Its output is the build kind, the application id, the app name, `versionName` and `versionCode`.
- **Release** (a `v*.*.*` tag): application id `dev.amaterasu.player`, name "Amaterasu", `versionName` is the tag without `v`, and `versionCode` is `major*1_000_000 + minor*1_000 + patch`. A tag that isn't plain `X.Y.Z`, with no pre-release or build suffix, or whose minor or patch is 1000 or more, is an error.
- **Nightly** (a push to `main`): application id `dev.amaterasu.player.nightly`, name "Amaterasu Nightly", `versionCode` is the workflow run number, and `versionName` is the base version, then `-nightly.<run>`, then `+g<short hash>`. The base version is the last release tag, or the Cargo version before the first tag, as the Docker workflow already does. The run number can't collide with release codes, because the application ids differ.
- **Pull request**: the release application id and name in a debug build, with the nightly's form of `versionName` and the run number as `versionCode`. It is never published.
- **Local** (no CI variables): the current fixed development version, so P6b's local loop is unchanged.
- The module lives with the Android project's build tooling and runs under bun. The workflow runs it once and hands its output to Gradle as properties. Gradle reads the application id, name, `versionName` and `versionCode` from those properties, with the local values as defaults.
- The app name comes from the build, not from a fixed string resource, so the nightly is labelled "Amaterasu Nightly" on the home screen.

### Workflow

- A new workflow next to the Docker workflow, with the same triggers (pull requests, pushes to `main`, `v*.*.*` tags, manual dispatch) and the same full-depth checkout, so the last tag can be found.
- Steps: checkout, Bun install, Java 21 and the Android SDK (`compileSdk`/`targetSdk` 36), resolve the release identity, build the web bundle and `cap sync` with `AMATERASU_MOBILE_MODE=production`, Gradle assemble, sign, publish. Every CI build, pull requests included, uses the production bundle: CI never talks to a LAN Server, and this checks the bundle that ships.
- Pull requests run a debug assemble and upload the APK as a workflow artifact. They read no secrets.
- Nightlies and releases run a release assemble, which keeps P6b's Gradle release guard. They are signed through a release signing config that reads the keystore and passwords from the four secrets: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`. The keystore is decoded into the runner's temp directory and never lands in the workspace. A release or nightly with any secret missing fails.
- **Nightly publishing:** one rolling GitHub pre-release named `nightly`. Each push to `main` moves its tag to the new commit and replaces its single APK asset. The tag name `nightly` never matches `v*.*.*`, so it never triggers the Docker workflow or a release build.
- **Release publishing:** the APK is attached to the GitHub Release for the tag, which the workflow creates if it doesn't exist yet. The asset is named `amaterasu-<version>.apk`.
- Gradle and Bun caches are keyed the way the existing workflow keys its caches.

### The release key wizard

- An interactive script walks the maintainer through the one-way steps only they can do:
  - creating the keystore with `keytool`
  - backing up the keystore and its passwords outside CI, confirmed before going on
  - base64-encoding it, and setting the four secrets with `gh secret set`
- It refuses to proceed over an existing keystore file or existing secrets unless the maintainer confirms.
- Keystore files are ignored by git.

### Versions across app and Server

- The first release tag is `v0.2.0`. The app's minimum Server version stays `0.2.0`.
- The Server's Cargo version becomes `0.2.0` now. Branch builds before the first tag then report `0.2.0+g<hash>`, which the app's comparison treats as `0.2.0`, so nightlies against a `main` Server do not warn.
- After that, a tag sets both the Server image version and the release app version, so an app and a Server of the same tag always agree.

### Prerequisite

- The `mobile` branch, which carries P6a and P6b, is merged into `main` before the nightly can publish, since nightlies build from `main`.

## Testing Decisions

A good test checks behaviour through a public interface, with expected values taken from this spec rather than worked out the way the code does.

- **Release identity (unit).** The one new seam. It is tested with bun against table-driven cases, without CI or Gradle:
  - a `v1.2.3` tag gives the release id, "Amaterasu", `versionName` `1.2.3` and `versionCode` `1002003`
  - `v0.2.0` gives `2000`, and `v10.0.0` gives `10000000`
  - a later tag always gives a larger code than an earlier one, across a minor and a major bump
  - `v1.2.3-rc1`, `v1.2`, `v1.1000.0` and `v1.2.1000` are refused with a message naming the problem
  - a push to `main` gives the nightly id, "Amaterasu Nightly", the run number as code, and a name built from the last tag, the run and the commit
  - with no tag yet, the base is the Cargo version
  - a pull request gives a debug build with the release id
  - no CI inputs give the local defaults
  - prior art: the table-driven version comparison tests of the P6b server-address module.
- **Packaging.** The pull request job's debug assemble is the packaging check. There is no separate test.
- **The release guard.** P6b's Gradle guard is unchanged. Nightly and release builds run through it.
- **By hand, in `docs/release-ci-checklist.md`**, in the style of the earlier checklists:
  - a pull request produces an installable artifact
  - a push to `main` updates the `nightly` pre-release, and the nightly installs next to the release app with its own name and data
  - a second nightly upgrades the first
  - the wizard creates and backs up the key, and sets the secrets
  - the `v0.2.0` tag attaches a signed APK and publishes the Docker image of the same version
  - a later release installs over `v0.2.0` keeping its data, which closes P6b's app-update row
  - Wi-Fi only against the deployed Server, which closes P6b ticket 08
  - a release app against a `v0.2.0` Server shows no too-old warning.

## Out of Scope

- An in-app updater, or a "newer app available" notice.
- Play Store or F-Droid distribution, app bundles (AAB), and Play signing.
- iOS.
- Signing pull request builds, or publishing them anywhere but as workflow artifacts.
- Showing the app's own version inside the app.
- Changing what the app or the Server does at runtime, apart from the Cargo version bump.
- Release notes or changelog generation.

## Further Notes

- **Losing the keystore is permanent.** Installs signed with it can never be upgraded, only uninstalled and reinstalled, losing their Downloads. That is why the backup is part of the wizard rather than advice next to it.
- The nightly and the release app are separate apps to Android, with separate storage. Downloads in one are not visible to the other.
- The repository on GitHub is where both workflows run. The design doc calls it the push mirror.
- Nightlies built before the first tag carry `0.2.0` as their base once the Cargo version is bumped. If `v0.2.0` is tagged later than expected, nightly version names may briefly claim a release that doesn't exist yet. This is accepted.

## Comments
