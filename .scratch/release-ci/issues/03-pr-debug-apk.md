# 03: Pull requests build a debug APK

**What to build:** A new GitHub Actions workflow next to the Docker workflow. For now it runs on pull requests and manual dispatch. It checks out at full depth (so the last tag can be found), sets up Bun, Java 21 and the Android SDK (`compileSdk`/`targetSdk` 36), resolves the release identity from ticket 02, builds the web bundle and runs `cap sync` with `AMATERASU_MOBILE_MODE=production`, runs a debug assemble with the identity's properties, and uploads the APK as a workflow artifact. It reads no secrets. Gradle and Bun downloads are cached, keyed the way the Docker workflow keys its caches. A failing web bundle fails the job. Source: `../spec.md`, "Workflow", user stories 15–18, 34.

**Blocked by:** 02

**Status:** resolved

- [x] The workflow triggers on pull requests and `workflow_dispatch`, and references no secrets
- [x] It uses the production bundle and sync, and a debug assemble with the pull-request identity (release id and name, nightly-style version name, run number as code)
- [x] The debug APK is uploaded as a workflow artifact
- [x] Gradle and Bun caches are configured
- [x] The workflow file passes `actionlint` (or an equivalent check); the build steps are run locally where possible
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

- `.github/workflows/android-apk.yml`. actionlint 1.7.12 passes (without shellcheck). The identity step was run locally with a pull-request ref, and the production web bundle built; `cap sync` and the Gradle assemble were not run locally (the Gradle project was busy with ticket 04), so their first run is in CI. A "Pick Gradle variant" step maps the build kind to a Gradle task: pull requests build debug, and any other kind fails until tickets 05 and 06 add signed release builds.
- 2026-12-16, review: the "Pick Gradle variant" step is gone; the release identity prints the variant (`AMATERASU_GRADLE_VARIANT`) and the assemble steps read it.
- 2026-12-16, review, accepted: the Bun cache keys on `hashFiles` of the lockfiles and Gradle uses setup-gradle's basic provider (keyed on the Gradle files' hashes), rather than mirroring the Docker workflow. Its buildx `type=gha` cache stores Docker layers and doesn't apply to Gradle or Bun downloads, so "keyed the way the Docker workflow keys its caches" is met in spirit: content-hashed keys on the GitHub Actions cache.
