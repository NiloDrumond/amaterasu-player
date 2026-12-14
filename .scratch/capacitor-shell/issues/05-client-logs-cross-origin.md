# 05: Client logs reach the Server in cross-origin mode

**What to build:** The client logger posts its batch to the Server's address, carrying the bearer header while a session credential is held, in cross-origin mode. With an empty API base it posts to the same-origin path as today. Source: `spec.md`, "The web bundle inside the app" → "Client logs".

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] `logger.test.ts`: in cross-origin mode the batch posts to the Server's address with the bearer header; with an empty base it posts to the same-origin path
- [x] The unload flush still works (check what it uses; `sendBeacon` cannot carry headers). Same origin it keeps `sendBeacon`; in cross-origin mode it posts with `fetch` + `keepalive` and the bearer instead.
- [x] `mise run check` is at 0 errors and 0 warnings, and the web tests pass
