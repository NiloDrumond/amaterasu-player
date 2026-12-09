# 04: An expired media token mid-track retries once

**What to build:** In cross-origin mode, a track whose media token runs out while it plays or sits paused gets a fresh token, its URL is resolved again, and it resumes at the same position. This happens once per track, and only again once the track has played since. If the retry fails as well, the existing playback-error behaviour takes over: skip to the next track, or stop at the end of the queue. Local Downloads and the web deployment go straight to the existing behaviour. Source: `spec.md`, "Web client", "Expiry mid-track", and user stories 10–11.

An element error cannot show the status, so every playback error on a remote URL in cross-origin mode is treated as a possible expired token.

**Blocked by:** 03

**Status:** resolved

- [x] `player-playback-error.test.ts`: in cross-origin mode, the first error on a remote track refreshes the token and resumes at the same position
- [x] A second error on the same track skips, or stops at the end of the queue
- [x] A local Downloads track skips straight away
- [x] With an empty API base, the track skips straight away and no token is requested
- [x] A dev build can shorten the media-token TTL, so ticket 05 can force an expiry
- [x] `mise run check` is at 0 errors and 0 warnings
