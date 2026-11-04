# 05: P5 offline playback checklist

**What to build:** `docs/offline-playback-checklist.md`, in the shape of `docs/pwa-shell-checklist.md`, written and then walked in a browser against the built image. The results are recorded the way the P4 walkthrough was. Source: `docs/offline-playback-plan.md` Task 9, Step 3.

**Blocked by:** 02 (Play a downloaded track from local storage), 03 (Download an album as a group), 04 (Signed-in shell opens offline with a cached profile)

**Status:** ready-for-agent

- [ ] The checklist contains at least these rows:
  - Downloading an album shows progress and ends `done` for every track
  - DevTools shows the records in IndexedDB and the files in the OPFS
  - Offline, a cold launch renders the signed-in shell
  - Offline, a downloaded track plays and seeks
  - Offline, the visualizer animates during local playback (Review Focus 5)
  - Offline, a never-downloaded track fails without breaking the player
  - 20 track changes leave no object URLs behind (Review Focus 3)
  - Online, an undownloaded track still streams
  - Killing the tab mid-download leaves the track re-downloadable (Review Focus 1)
  - Signing out clears the cached profile (Review Focus 4)
  - Playback is audible (needs a human)
- [ ] Every row has been walked against the built image and its result recorded
- [ ] Any row a human must confirm is marked as such, not ticked by the agent
