# 02: Release identity drives the APK's id, name and version

**What to build:** The pure **release identity** module, and Gradle reading its output. Given the git ref, the workflow run number, the last release tag reachable from the commit, the Server's Cargo version and the commit's short hash, it decides the build kind, application id, app name, `versionName` and `versionCode` for a release, a nightly, a pull request or a local build, exactly as `../spec.md` "Release identity" lays out, refusing bad tags with a message naming the problem. It lives with the Android project's build tooling and runs under bun, with a small entry point CI can call to print the values as Gradle properties.

Gradle reads the application id, app name, `versionName` and `versionCode` from those properties, defaulting to the local values. The app name comes from the build rather than a fixed string resource, so a nightly is labelled "Amaterasu Nightly" on the home screen. With no properties passed, `mise run mobile:apk` builds the same debug APK as today. Source: `../spec.md`, "Release identity", user stories 5, 6, 10, 13, 21, 31–33.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Table-driven bun tests cover every bullet under "Release identity (unit)" in the spec's Testing Decisions, with expected values taken from the spec (prior art: the server-address version comparison tests)
- [x] The tests run as part of `mise run check` (or the task the web tests run under), so a broken version code fails locally
- [x] `mise run mobile:apk` with no CI variables still builds the debug APK with the local application id, name and version
- [x] Passing nightly properties to Gradle builds an APK whose application id is `dev.amaterasu.player.nightly`, whose label is "Amaterasu Nightly", and whose version name and code are the ones passed (checked with `aapt`/`apkanalyzer` or on a device)
- [x] `mise run check` is at 0 errors and 0 warnings (cargo, svelte-check, eslint and the identity tests clean; prettier flagged only ts-rs bindings left unformatted by a concurrent `cargo test` in the working tree, not part of this change)

Entry point for the workflow: `bun apps/mobile/scripts/release-identity-cli.ts >> "$GITHUB_ENV"`. It reads `GITHUB_REF`, `GITHUB_RUN_NUMBER` and `GITHUB_SHA` (no `GITHUB_REF`: local), finds the last `v*.*.*` tag with `git describe` and the Cargo version from `apps/server/Cargo.toml`, and prints `ORG_GRADLE_PROJECT_amaterasu{BuildKind,ApplicationId,AppName,VersionName,VersionCode}=<value>` lines. A ref other than a tag or `main` (a pull request, or a manual run on another branch) is a `pull-request` build.
