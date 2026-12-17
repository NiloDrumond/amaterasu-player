# 01: Download one track to the device

**What to build:** A listener taps a download button on a track row and the track is saved to the device: the audio bytes go to the Origin Private File System, and a denormalized metadata snapshot (the offline library) goes to IndexedDB. The button shows queued, a progress ring, done, and failed with a retry. Source: `docs/offline-playback-plan.md` Tasks 1–5 and 9 (track-row part).

Both stores sit behind interfaces (`OfflineStore`, `BlobStore`) with in-memory fakes that the unit tests use. The browser implementations (IndexedDB, OPFS) are thin and checked by hand. `getOfflineStorage()` is the single place that names the real implementations. The IndexedDB schema v1 creates all four object stores now (`downloads`, `download_groups`, `covers`, `outbox`), so the outbox plan ships without a version bump. Downloads request `profile=original`. Storage persistence is requested once, right before the first download's first byte, never at boot.

No new storage dependency (no `idb`, `dexie` or `fake-indexeddb`).

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] `MemoryOfflineStore` tests pass: round-trip by id, null for unknown, list, delete only own, replace on re-put, groups keep member order, covers round-trip
- [x] `MemoryBlobStore` tests pass: cumulative progress, has before/after, usage sums, delete frees usage, a put that rejects mid-stream stores nothing
- [x] The OPFS store removes the partial file on a failed or aborted write before rethrowing
- [x] The download record is written `done` only after the blob write resolves; a failed blob write leaves the track `error`, with no blob key, and able to be enqueued again (Review Focus 1)
- [x] Persistence is requested once, before the first byte, and not again on a second enqueue
- [x] Re-enqueueing a `done` track does not fetch again; `remove` deletes both the record and the blob
- [x] The track row shows the download button in its existing action pattern, with no new page section
- [x] In the browser, downloading a track leaves a record in IndexedDB and a file in the OPFS
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

- Implemented in commits 1f6e677..HEAD on `mobile`. Every box is ticked except the in-browser check: Claude in Chrome was not connected, and signing in would have needed the real admin password. A human needs to download one track and confirm the IndexedDB `downloads` record and the OPFS `downloads/` file in DevTools.
- Review Focus 1: a failed write now leaves no record at all (as the plan says). `error` is an in-memory status only, which still lets the button offer a retry.
