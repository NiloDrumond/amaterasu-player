# 02: `BlobStore.fetchInto` with classified rejections

**What to build:** `BlobStore.put(key, stream, onProgress)` becomes `fetchInto(key, url, signal, onProgress)`: the store does the fetch, so ticket 07's native store can keep bytes off the bridge. Source: `spec.md`, "Downloads: `fetchInto`".

It resolves with the bytes stored and keeps the P5 contract that a failed or aborted call leaves nothing under the key. Rejections are classified (HTTP status, network failure, storage failure, abort). The queue keeps its retry policy unchanged, but takes the classification from the rejection instead of the response. `OpfsBlobStore` moves the current fetch-and-stream into `fetchInto`. `MemoryBlobStore` gets an injected `fetch`.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] `blob-store.test.ts`: `fetchInto` stores the body and reports progress; an HTTP error, a body dropped part-way and an abort each leave nothing under the key
- [x] `downloads.test.ts`: existing retry tests carry over with classified rejections as input; a storage failure fails at once
- [x] Downloads still work in the browser (OPFS) end to end
- [x] `mise run check` is at 0 errors and 0 warnings, and the web tests pass

**Verified:** the browser box was checked locally on 2026-12-14, against the tree at `0d14d18`: a local Server (debug build of `apps/server` on `127.0.0.1:8080`, run outside the repo so `.env` was not loaded) on a throwaway database `amaterasu_fi02` in the dev Postgres, with `LIBRARY_PATH` set to one album (28 MP3 tracks) and a throwaway admin `fi02@test.local`; a production bundle (`bun run build`, empty API base) served by `vite preview` on `http://localhost:4173`, whose proxy sends `/api` to the Server; headless Chrome with a throwaway profile driven over the DevTools protocol. Cookie sign-in, then the album page's Download button. All 28 records reached `done` with profile `mp3-320`, OPFS `/downloads` held 28 files (149 MB), and each file's size matched its record's `bytes`. With the network cut (DevTools offline emulation, so requests failed at the socket) a cold load of the group page came from the service worker, and a row click played the track from a `blob:` URL; a seek to 100 s played on. Ticket 03: a stray `track%3Aorphan-test` file was written into OPFS `/downloads` with no record, and the page was reloaded: the stray file was gone, the 28 album files and records were untouched, the Downloads page showed "28 of 28 · 149 MB", and the album still played offline from OPFS. `navigator.storage.persisted()` was `false` on `localhost`, as before. The Server, the preview server, Chrome and its profile and the database were removed afterwards, and the dev Postgres container was stopped again.
