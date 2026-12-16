# 04: Release signing and the key wizard

**What to build:** A release signing config in Gradle that reads the keystore path, keystore password, key alias and key password from the build, and fails a release build with a clear message when any of them is missing, so an unsigned release is never produced. Debug builds and the local `mise run mobile:apk` loop are untouched, and P6b's release guard still runs first.

An interactive wizard script that walks the maintainer through the one-way steps: create the keystore with `keytool`; back up the keystore and its passwords outside CI, confirmed before going on; base64-encode it and set `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD` with `gh secret set`. It refuses to proceed over an existing keystore file or existing secrets unless the maintainer confirms. Keystore files are ignored by git. Source: `../spec.md`, "Workflow" (signing), "The release key wizard", user stories 4, 20, 23, 26–30, and "Further Notes".

**Blocked by:** 02

**Status:** ready-for-agent

- [ ] With a throwaway test keystore passed in, a production-synced release assemble produces a signed APK (verified with `apksigner verify`)
- [ ] A release assemble with any signing value missing fails, naming what is missing
- [ ] A release assemble of a development sync still fails at P6b's guard
- [ ] The wizard creates a keystore, blocks on the backup confirmation, and sets the four secrets; it refuses an existing keystore or existing secrets without confirmation (walked with a throwaway path and `gh` stubbed or dry-run; the real run is the human's, in ticket 07)
- [ ] Keystore files (`*.jks`, `*.keystore`) are git-ignored
- [ ] `mise run check` is at 0 errors and 0 warnings
