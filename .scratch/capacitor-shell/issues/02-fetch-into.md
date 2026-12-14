# 02: `BlobStore.fetchInto` with classified rejections

**What to build:** `BlobStore.put(key, stream, onProgress)` becomes `fetchInto(key, url, signal, onProgress)`: the store does the fetch, so ticket 07's native store can keep bytes off the bridge. Source: `spec.md`, "Downloads: `fetchInto`".

It resolves with the bytes stored and keeps the P5 contract that a failed or aborted call leaves nothing under the key. Rejections are classified (HTTP status, network failure, storage failure, abort). The queue keeps its retry policy unchanged, but takes the classification from the rejection instead of the response. `OpfsBlobStore` moves the current fetch-and-stream into `fetchInto`. `MemoryBlobStore` gets an injected `fetch`.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [x] `blob-store.test.ts`: `fetchInto` stores the body and reports progress; an HTTP error, a body dropped part-way and an abort each leave nothing under the key
- [x] `downloads.test.ts`: existing retry tests carry over with classified rejections as input; a storage failure fails at once
- [ ] Downloads still work in the browser (OPFS) end to end
- [x] `mise run check` is at 0 errors and 0 warnings, and the web tests pass
