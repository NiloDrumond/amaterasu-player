# 01: Missing rows answer 404

**What to build:** A listener who opens an album that no longer exists sees "Album not found" instead of a 500. The server's error response maps a `sqlx` row-not-found database error to 404 Not Found, so every other single-row lookup that misses answers 404 too. A miss is no longer logged as a database failure, and real database failures still answer 500. The mapping lives in the error response only, so internal code that matches on the error keeps working. Source: `spec.md`, "Server error mapping".

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] A row-not-found database error responds 404
- [x] Any other database error responds 500
- [x] A row-not-found is not logged as a database error
- [x] Internal callers that match on the error behave as before
- [x] In the browser, an unknown album id shows "Album not found"
- [x] `mise run check` is at 0 errors and 0 warnings
- Checked in a browser on 2026-11-05 against the dev server and a scratch database: an unknown album id shows "404 / Album not found", and the server logged no error for the miss.
