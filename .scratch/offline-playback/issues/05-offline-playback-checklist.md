# 05: P5 offline playback checklist

**What to build:** `docs/offline-playback-checklist.md`, in the shape of `docs/pwa-shell-checklist.md`, written and then walked in a browser against the built image. The results are recorded the way the P4 walkthrough was. Source: `docs/offline-playback-plan.md` Task 9, Step 3.

**Blocked by:** 02 (Play a downloaded track from local storage), 03 (Download an album as a group), 04 (Signed-in shell opens offline with a cached profile)

**Status:** resolved

- [x] The checklist contains at least these rows:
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
- [x] Every row has been walked against the built image and its result recorded
- [x] Any row a human must confirm is marked as such, not ticked by the agent

## Comments

- `docs/offline-playback-checklist.md` written and walked on 2026-11-05 against image `a282525109fc`, built at `9d7ced8`, with a real server outage. Ten of the eleven rows pass. The "Every row has been walked" box stays open only because "Playback is audible" needs a person; the steps are on that row. Once it is confirmed, tick that row, tick this ticket's box, and set this ticket to `resolved`.
- The visualizer row passes with a limit: the bars draw while a track list is on screen, but after a cold offline launch nothing renders them, because only server-loaded table cells use `AudioVisualizer`. The analyser itself ran on `blob:` audio with real signal, but Review Focus 5's proof is audible and animating, so it holds only once the human row is confirmed.
- No code changed. Seven defects are recorded in the checklist, none blocking. Worth a decision: the visualizer limit above, a track failing offline in silence (no `onerror`, no skip), and downloads and the queue surviving sign-out.
- "Playback is audible" confirmed by a human on 2026-11-05: with the app container stopped, playback carried on ("Verified. After stopping it still plays"). Every row is settled, and Review Focus 5 with it.
- Defects revisited on 2026-11-05, with the result recorded on each in the checklist. Fixed: 2, 3 and 7. Decided by the maintainer: on 6, signing out clears the queue and the title, and downloads stay. Still open: 1 and 4 wait on the Downloads view, and 5 on P6.
- The walkthrough predates `offline-shell-recovery` (`fa92c59` and later), so its "cold launch" and sign-out rows are as they read at `9d7ced8`. Tickets 02 and 03 of that spec walked those paths afterwards. The P5 rows have not been rewalked as a whole against a newer image.
