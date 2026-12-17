# 02: Play a downloaded track from local storage

**What to build:** When the current track has been downloaded, the player plays it from the device; otherwise it streams from the server as it does today. With the network cut in DevTools, a downloaded track plays, seeks, and the visualizer still animates. Source: `docs/offline-playback-plan.md` Tasks 6–7.

`resolveStreamUrl(track, store, blobs)` is pure. A `done` record whose blob exists returns the local object URL; anything else returns the remote stream URL. In the player, `streamUrl` changes from derived to state assigned once per track change. It is never assigned the remote URL first and then swapped for the local one, since a swap restarts the track. `PlayerState` takes an optional resolver. The default one reaches for the offline storage lazily, inside the call, and falls back to the remote URL on any error, so `PlayerState` still constructs under node.

The `<audio>` element gets `crossorigin="anonymous"` with a comment naming the trap: `MediaElementSource` on a cross-origin element without CORS outputs silence instead of throwing.

**Blocked by:** 01 (Download one track to the device)

**Status:** resolved

- [x] Resolver tests pass: downloaded → local, no record → remote, error record → remote, done record with missing blob → remote, throwing store → remote
- [x] Resolving twice for the same track yields a single `src` assignment (Review Focus 2)
- [x] The previous object URL is revoked on track change and on teardown, and only URLs this code created are revoked (Review Focus 3)
- [x] `player-queue.test.ts` and `player-persistence.test.ts` stay green without being edited
- [x] `crossorigin="anonymous"` is on the audio element; online streaming and the visualizer still work (Review Focus 5)
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

- Implemented in f68168e..4fcca87 on `mobile`. Every box is ticked except the browser one. `crossorigin="anonymous"` is on the element, but nobody has yet checked in a real browser that online streaming plays and the visualizer animates (Review Focus 5). A human needs to check that, and also the ticket's DevTools run: cut the network, then play and seek a downloaded track with the visualizer moving.
- Fixes from the review: a rejecting resolver streams instead of leaving `streamUrl` null. While the next track resolves, the `<audio>` element is unloaded, because removing `src` alone leaves the old track playing and `next()` would audibly seek it to 0. A play `AbortError` from that interruption no longer sets `isPlaying = false`.
- The resolution is triggered by hand from each queue/index mutator, not reactively. `$effect` does not run under the node test runtime, and nothing outside `PlayerState` writes `queue` or `index`. A new mutator must call `resolveCurrentUrl()`.
- Browser check done by a human: `crossorigin="anonymous"` is on the audio element, online streaming and the visualizer still work (Review Focus 5). Reported as "everything works".
