# 06: v*.*.* tags attach a signed release APK

**What to build:** The Android workflow also runs on `v*.*.*` tags, the same tags the Docker workflow publishes on. A tag build resolves the release identity (a bad tag fails with the identity's message), runs a signed release assemble, and attaches `amaterasu-<version>.apk` to the GitHub Release for that tag, creating the release if it doesn't exist yet. Missing signing secrets fail the job. Source: `../spec.md`, "Workflow" (release publishing), user stories 1–3, 19–24.

**Blocked by:** 05

**Status:** resolved

- [x] The workflow's triggers match the Docker workflow's (pull requests aside)
- [x] A tag build attaches `amaterasu-<version>.apk` to that tag's GitHub Release, creating it when missing, and re-running replaces rather than duplicates the asset
- [x] A tag that isn't plain `X.Y.Z`, or has a minor or patch of 1000 or more, fails the job with the identity's message
- [x] A missing secret fails the job before anything is published
- [x] The workflow file passes `actionlint` (or an equivalent check)

## Comments

- `.github/workflows/android-apk.yml` now also runs on `v*.*.*` tags, so its triggers are the Docker workflow's plus pull requests. Tag builds take the existing signed path (`kind=release`), whose secret check runs in the build job, before the publish job can start.
- `Resolve release identity` now sets `pipefail`. Without it, the `| tee` hid the CLI's exit code under the runner's default `bash -e` shell: a bad tag passed this step and failed later with a vaguer message.
- A new `publish-release` job is the only one with `contents: write`. It checks that the tag equals `v<versionName>`, creates the release only if `gh release view` finds none (`--verify-tag`, so it never tags the default branch), and falls back to an existing release if `create` loses a race. Then it runs `gh release upload --clobber`, which deletes and re-uploads an asset with the same name. The Docker workflow creates no GitHub Release, so the only other creator is the maintainer by hand. An existing release keeps its title and notes.
- Verified locally: actionlint, the identity step for good and bad tags (`-rc1`, `v1.2`, minor or patch 1000), and the publish script against a stub `gh` (release missing, present, created concurrently, create failing, re-run with the asset already there, wrong APK count, tag/version mismatch). Not verified: a real tag run on GitHub, and `gh release view` against a draft release.
- 2026-12-16, review, accepted: a tag like `v1.2` doesn't trigger the workflow at all, so the identity's "not a plain vX.Y.Z" message never shows for it. The trigger is `v*.*.*`, the same glob the Docker workflow uses, so both publish on exactly the same tags; the identity's refusal still covers tags the glob lets through (`v1.2.3-rc1`, `v01.2.3`, a minor or patch of 1000).
