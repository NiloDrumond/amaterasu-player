# 06: v*.*.* tags attach a signed release APK

**What to build:** The Android workflow also runs on `v*.*.*` tags, the same tags the Docker workflow publishes on. A tag build resolves the release identity (a bad tag fails with the identity's message), runs a signed release assemble, and attaches `amaterasu-<version>.apk` to the GitHub Release for that tag, creating the release if it doesn't exist yet. Missing signing secrets fail the job. Source: `../spec.md`, "Workflow" (release publishing), user stories 1–3, 19–24.

**Blocked by:** 05

**Status:** ready-for-agent

- [ ] The workflow's triggers match the Docker workflow's (pull requests aside)
- [ ] A tag build attaches `amaterasu-<version>.apk` to that tag's GitHub Release, creating it when missing, and re-running replaces rather than duplicates the asset
- [ ] A tag that isn't plain `X.Y.Z`, or has a minor or patch of 1000 or more, fails the job with the identity's message
- [ ] A missing secret fails the job before anything is published
- [ ] The workflow file passes `actionlint` (or an equivalent check)
