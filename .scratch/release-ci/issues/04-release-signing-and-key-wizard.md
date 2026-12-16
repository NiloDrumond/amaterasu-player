# 04: Release signing and the key wizard

**What to build:** A release signing config in Gradle that reads the keystore path, keystore password, key alias and key password from the build, and fails a release build with a clear message when any of them is missing, so an unsigned release is never produced. Debug builds and the local `mise run mobile:apk` loop are untouched, and P6b's release guard still runs first.

An interactive wizard script that walks the maintainer through the one-way steps: create the keystore with `keytool`; back up the keystore and its passwords outside CI, confirmed before going on; base64-encode it and set `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD` with `gh secret set`. It refuses to proceed over an existing keystore file or existing secrets unless the maintainer confirms. Keystore files are ignored by git. Source: `../spec.md`, "Workflow" (signing), "The release key wizard", user stories 4, 20, 23, 26–30, and "Further Notes".

**Blocked by:** 02

**Status:** resolved

- [x] With a throwaway test keystore passed in, a production-synced release assemble produces a signed APK (verified with `apksigner verify`)
- [x] A release assemble with any signing value missing fails, naming what is missing
- [x] A release assemble of a development sync still fails at P6b's guard
- [x] The wizard creates a keystore, blocks on the backup confirmation, and sets the four secrets; it refuses an existing keystore or existing secrets without confirmation (walked with a throwaway path and `gh` stubbed or dry-run; the real run is the human's, in ticket 07)
- [x] Keystore files (`*.jks`, `*.keystore`) are git-ignored
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

- Gradle properties for the workflow (set as `ORG_GRADLE_PROJECT_<name>`, or `-P<name>=...`): `amaterasuKeystorePath` (the keystore decoded from `ANDROID_KEYSTORE_BASE64` into `$RUNNER_TEMP`), `amaterasuKeystorePassword` (`ANDROID_KEYSTORE_PASSWORD`), `amaterasuKeyAlias` (`ANDROID_KEY_ALIAS`), `amaterasuKeyPassword` (`ANDROID_KEY_PASSWORD`). `checkReleaseSigning` runs on `preReleaseBuild` after P6b's `checkReleaseSync`, and fails naming the missing properties, or a keystore path that isn't a file. Debug builds don't read them.
- Wizard: `apps/mobile/scripts/release-key-wizard.sh` (5 stages; run from a terminal, with `gh auth login` done). It makes a PKCS12 keystore, so the key password equals the keystore password and both secrets get the same value. It never overwrites a keystore file: an existing path can only be reused, after confirming and unlocking it. Nothing is written to `.env`.
- Verified: a production-synced `assembleRelease` with a throwaway keystore passes `apksigner verify`, and so does one signed from the wizard walk's secrets, decoded the way CI will; leaving out the alias and key password fails naming both; a development sync fails at P6b's guard with signing passed or not; `mise run mobile:apk` still builds the debug APK. Wizard walked with `gh` stubbed: fresh run sets the four secrets (base64 round-trips to the keystore); "n" at the backup gate keeps blocking; declining over existing secrets or an existing keystore stops with nothing set; a wrong password on a reused keystore stops.
- 2026-12-16, review: a failing `gh secret set` used to be recorded as skipped, and the wizard still printed "Setup complete". It now stops, naming the secret, gh's error and the secrets already set. Re-walked with a stub `gh` failing on `ANDROID_KEY_ALIAS`: it stopped after setting the first two, with no "Setup complete"; with every `gh secret set` succeeding it still sets all four. The signing names live in `build.gradle`, the workflow and the wizard; each now points at the other two.
