# 01: Server reports 0.2.0 before the first tag

**What to build:** The Server's Cargo version becomes `0.2.0`, so a Server built from a branch before the first release tag reports `0.2.0+g<hash>` from `GET /api/server`. The app's version comparison treats that as `0.2.0`, which meets its minimum, so a nightly talking to a `main` Server no longer warns that the Server is too old. The app's minimum Server version stays `0.2.0`. Source: `../spec.md`, "Versions across app and Server", user story 25.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] The Server's Cargo version is `0.2.0`, and the lockfile agrees
- [ ] A local Server reports `0.2.0` from `GET /api/server`
- [ ] The app's minimum Server version is unchanged at `0.2.0`
- [ ] `mise run check` is at 0 errors and 0 warnings, and the server and web tests pass
