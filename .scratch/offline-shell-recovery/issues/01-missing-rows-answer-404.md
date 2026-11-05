# 01: Missing rows answer 404

**What to build:** A listener who opens an album that no longer exists sees "Album not found" instead of a 500. The server's error response maps a `sqlx` row-not-found database error to 404 Not Found, so every other single-row lookup that misses answers 404 too. A miss is no longer logged as a database failure, and real database failures still answer 500. The mapping lives in the error response only, so internal code that matches on the error keeps working. Source: `spec.md`, "Server error mapping".

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] A row-not-found database error responds 404
- [ ] Any other database error responds 500
- [ ] A row-not-found is not logged as a database error
- [ ] Internal callers that match on the error behave as before
- [ ] In the browser, an unknown album id shows "Album not found"
- [ ] `mise run check` is at 0 errors and 0 warnings
