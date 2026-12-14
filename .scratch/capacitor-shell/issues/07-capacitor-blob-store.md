# 07: Native downloads: `CapacitorBlobStore`

**What to build:** In the app, downloads are written straight into `Directory.Data` by `@capacitor/file-transfer`, never crossing the bridge, and play back from a `Capacitor.convertFileSrc()` URL with seeking. Source: `spec.md`, "Downloads: `fetchInto`" → `CapacitorBlobStore` and "Which store", "Orphan reconciliation" (its temp-file bullet), user stories 40–48.

Download to a temporary name and rename on completion. An abort rejects at once; if the plugin cannot cancel, delete the temp file when the transfer ends. Classify failures (an unclassifiable one counts as network). `usage` and `clear` walk the downloads directory, temp files included. `keys()` lists completed files. Delete leftover temp files at launch. The offline storage factory picks this store in the app and OPFS in the browser.

No unit tests, like `OpfsBlobStore`. Keep the plugin out of the browser bundle.

**Blocked by:** 02, 03, 06

**Status:** ready-for-agent

- [ ] `CapacitorBlobStore` implements the full `BlobStore` interface, including `fetchInto` and `keys()`
- [ ] The factory selects it only in the app; the browser bundle carries none of it
- [ ] Temp-file cleanup at launch
- [ ] `mise run check` is at 0 errors and 0 warnings, the web tests pass, and the debug APK still builds
- [ ] On a phone (human, ticket 10's checklist): album download, cancel, full storage, usage and clear-all, offline playback with seeking
