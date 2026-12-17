# 07: Native downloads: `CapacitorBlobStore`

**What to build:** In the app, downloads are written straight into `Directory.Data` by `@capacitor/file-transfer`, never crossing the bridge, and play back from a `Capacitor.convertFileSrc()` URL with seeking. Source: `spec.md`, "Downloads: `fetchInto`" → `CapacitorBlobStore` and "Which store", "Orphan reconciliation" (its temp-file bullet), user stories 40–48.

Download to a temporary name and rename on completion. An abort rejects at once; if the plugin cannot cancel, delete the temp file when the transfer ends. Classify failures (an unclassifiable one counts as network). `usage` and `clear` walk the downloads directory, temp files included. `keys()` lists completed files. Delete leftover temp files at launch. The offline storage factory picks this store in the app and OPFS in the browser.

No unit tests, like `OpfsBlobStore`. Keep the plugin out of the browser bundle.

**Blocked by:** 02, 03, 06

**Status:** resolved

- [x] `CapacitorBlobStore` implements the full `BlobStore` interface, including `fetchInto` and `keys()`
- [x] The factory selects it only in the app; the browser bundle carries none of it
- [x] Temp-file cleanup at launch
- [x] `mise run check` is at 0 errors and 0 warnings, the web tests pass, and the debug APK still builds
- [x] On a phone (human, ticket 10's checklist): album download, cancel, full storage, usage and clear-all, offline playback with seeking

**Note:** every box but the phone one is done; that one goes to ticket 10's checklist, so Status stays `ready-for-agent` until it is walked.

**Done:**
- `$lib/native/capacitor-blob-store.ts`. Both plugins are read off the injected global (`capacitorPlugin('Filesystem')`, `capacitorPlugin('FileTransfer')`); no npm package is loaded. Neither package's JS adds anything the raw objects lack: `@capacitor/file-transfer` 2.0.7 and `@capacitor/filesystem` 8.1.6 only call `registerPlugin` and set up Synapse (OutSystems/Cordova bridging). Progress uses the raw `addListener('progress')`; bridge rejections carry `code`, `message` and `data` (`CapacitorException` in `native-bridge.js`).
- Files live in `Directory.Data` under `downloads/`. File names are the key percent-encoded with `%` swapped for `~` (and `~` encoded first), so the `convertFileSrc` URL has no `%` for the shell's file server to decode.
- `fetchInto`: downloads to `<name>.<uuid>.part` (path from `Filesystem.getUri`), `stat`s it for the byte count, deletes any existing file under the key, renames. The plugin has no cancel: an abort rejects at once, stops reporting progress, and deletes the `.part` file when the native transfer ends. Progress events are plugin-wide, so they are filtered by `url`.
- Classification (`classifyTransferError`, unit-tested): `OS-PLUG-FLTR-0010`/`-0009` with `data.httpStatus` is `http`; `ENOSPC`/"No space left" in the message or `data.exception` is `storage`; anything else is `network`. A setup, `stat` or rename failure is `storage`. Whether a full disk really surfaces as `ENOSPC` text is for the phone check; if not, it is retried three times as a network failure and then fails.
- `getUrl`: `Capacitor.convertFileSrc(stat.uri)` (`convertFileSrc` added to `$lib/platform.ts`); rejects when the file is missing, so playback falls back to the stream. Revoking it as an object URL is a no-op.
- `keys()` skips `.part` files; `usage` and `clear` walk the whole directory.
- Launch cleanup: the store's first use (reconciliation in `Downloads.#launch()`) creates the directory and deletes every `.part` file; nothing is in flight yet. No `BlobStore` interface change.
- Factory: `createOfflineStorage({ native })` in `offline-storage.ts`, tested; `getOfflineStorage()` passes `isNativeApp()`. Like `$lib/native/preferences.ts`, the wrapper ships in the browser bundle but is never constructed there; a production build has no `@capacitor/`, `registerPlugin`, `WebPlugin` or `CapacitorStorage` in any chunk.
- Known cosmetic gap: an aborted transfer keeps running natively, so if the same track is re-queued before it ends, both transfers report progress under the same URL and the bar can jump.

## Comments

**2026-12-15, phone walk:** album download, cancel, failures, usage, clear-all and offline playback with seeking all passed.
