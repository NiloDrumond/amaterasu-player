# 05: Every push to main publishes a nightly

**What to build:** The Android workflow also runs on pushes to `main`. A nightly resolves the nightly identity, decodes the keystore from `ANDROID_KEYSTORE_BASE64` into the runner's temp directory (never the workspace), runs a signed release assemble through P6b's release guard, and publishes to one rolling GitHub pre-release named `nightly`: its tag moves to the new commit and its single APK asset is replaced. Any missing signing secret fails the job. The `nightly` tag never matches `v*.*.*`, so it triggers neither the Docker workflow nor a release build. Source: `../spec.md`, "Workflow" (nightly publishing), user stories 8–14.

**Blocked by:** 03, 04

**Status:** ready-for-agent

- [ ] Pushes to `main` run a signed release assemble with the nightly identity; pull requests are unchanged and still read no secrets
- [ ] The keystore is decoded under the runner's temp directory
- [ ] The `nightly` pre-release is created if missing, its tag moved to the built commit, and its APK replaced, leaving exactly one asset
- [ ] A missing secret fails the job before anything is published
- [ ] The workflow file passes `actionlint` (or an equivalent check)
