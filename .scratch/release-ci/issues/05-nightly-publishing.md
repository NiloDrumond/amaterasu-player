# 05: Every push to main publishes a nightly

**What to build:** The Android workflow also runs on pushes to `main`. A nightly resolves the nightly identity, decodes the keystore from `ANDROID_KEYSTORE_BASE64` into the runner's temp directory (never the workspace), runs a signed release assemble through P6b's release guard, and publishes to one rolling GitHub pre-release named `nightly`: its tag moves to the new commit and its single APK asset is replaced. Any missing signing secret fails the job. The `nightly` tag never matches `v*.*.*`, so it triggers neither the Docker workflow nor a release build. Source: `../spec.md`, "Workflow" (nightly publishing), user stories 8–14.

**Blocked by:** 03, 04

**Status:** resolved

- [x] Pushes to `main` run a signed release assemble with the nightly identity; pull requests are unchanged and still read no secrets
- [x] The keystore is decoded under the runner's temp directory
- [x] The `nightly` pre-release is created if missing, its tag moved to the built commit, and its APK replaced, leaving exactly one asset
- [x] A missing secret fails the job before anything is published
- [x] The workflow file passes `actionlint` (or an equivalent check)

## Comments

- `.github/workflows/android-apk.yml` now also runs on pushes to `main`. Signing reads secrets in one step, `Assemble signed release APK`, and only for signed kinds (`nightly`, and later `release`). Pull requests take the debug step and never reach it.
- Publishing is a separate `publish-nightly` job, the only one with `contents: write`. It downloads the build job's artifact. Ticket 06 can add a `publish-release` job next to it, keyed on `needs.apk.outputs.kind == 'release'`.
- The asset has a fixed name, `amaterasu-nightly.apk`, so `releases/download/nightly/amaterasu-nightly.apk` is a stable download link.
- `main` runs queue instead of cancelling each other, so a publish never stops halfway.
- Verified locally: actionlint, the identity and variant steps for `main` and pull request refs, the missing-secret check and keystore decode/cleanup, and the publish script against a stub `gh` (release missing and release present). Not verified: a real run on GitHub (needs `mobile` merged to `main` and the secrets set).
- 2026-12-16, review: GitHub keeps only one pending run per concurrency group, so a quick third push to `main` replaces the queued second one and that commit gets no nightly. Accepted, and the workflow comment now says so. Also: the publish step runs with `pipefail` (a failing `gh release view` in the asset-cleanup loop fails the job), a 422 from moving a missing `nightly` tag falls back to creating it, and the one-APK check is `apps/mobile/scripts/take-one-apk.sh`, shared with `publish-release`. The checklist now watches for GitHub refusing to move the tag to a workflow-touching commit with `GITHUB_TOKEN`.
