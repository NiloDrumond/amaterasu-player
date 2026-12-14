# 03: Orphan reconciliation at launch

**What to build:** `BlobStore` gains `keys()`, the keys of completed blobs. At launch, before the download queue starts, a reconciliation step written once above the interface deletes every blob that no `done` download record names. It runs in the browser too. Source: `spec.md`, "Orphan reconciliation".

Records whose bytes are missing are left alone. `CapacitorBlobStore`'s own temp-file cleanup belongs to ticket 07.

**Blocked by:** 02

**Status:** ready-for-agent

- [ ] `blob-store.test.ts`: `keys()` lists only completed keys
- [ ] Reconciliation tests against `MemoryBlobStore` and the memory offline store: blobs with no `done` record go, blobs with one stay, an empty store is a no-op (prior art: `offline-library.test.ts`)
- [ ] It runs at launch before the queue starts
- [ ] `mise run check` is at 0 errors and 0 warnings, and the web tests pass
