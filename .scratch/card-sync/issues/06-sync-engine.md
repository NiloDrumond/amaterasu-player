# 06: The sync engine writes tracks onto a Card

**What to build:** The crate's one public entry point, `sync(&dyn ServerApi, card, options) -> Report`, with the `ServerApi` trait (fetch Card Listing, stream a track download), an in-memory fake, and a Card boundary over a directory root with a small free-space trait. It checks the Card binding (refuses a foreign Server/Account unless `adopt`), cleans stale `.part` files in `.amaterasu/tmp/`, plans (ticket 05), and executes in order: deletes (and empty-folder cleanup), moves, then adds and replaces with configurable concurrency (default 2), each written to `.amaterasu/tmp/*.part` and renamed into place, saving the manifest atomically after each file. Transient errors retry a few times; permanent ones and missing tracks are reported, and the report gives added, replaced, moved, deleted, failed and skipped counts, with a failure flag for a non-zero exit. Dry run returns the plan and budget without writing. A progress callback reports done/total, bytes and enough to compute an ETA. Source: `spec.md`, "Modules", "Sync semantics", "Card layout", "Testing Decisions" Seam 1; user stories 5, 6, 17–23, 30–43.

**Blocked by:** 05

**Status:** ready-for-agent

- [ ] Every Seam 1 scenario in the spec that does not involve playlists is a test against the fake and a temp dir
- [ ] An interruption after N downloads resumes on the next run and ends with a clean manifest
- [ ] No partial file ever appears under `Music/`
- [ ] `mise run check` is at 0 errors and 0 warnings

## Comments
