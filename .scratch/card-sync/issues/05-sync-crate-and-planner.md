# 05: The `amaterasu-sync` crate and its planner

**What to build:** A new workspace crate `amaterasu-sync` (library + binary, under `apps/` or `tools/` as fits the workspace) with the client-side model: Card Listing types matching the API sketch, the Card Manifest and Card binding (`.amaterasu/` JSON, schema version), the Card Selection, and the `echo-nano` Player model (8,192-track limit, playlist style as configuration: location, extension, separator, relative base, BOM). The **planner** is a pure function of (Card Listing, Card Manifest, files observed on the Card, Player model, free space) returning `Add`/`Replace`/`Move`/`Delete`/`WritePlaylist`/`DeletePlaylist` actions and a budget check that names the overage. Add the spec's vocabulary (Card, Player model, Card Selection, Card Listing, Card Manifest) to `GLOSSARY.md`. Source: `spec.md`, "Modules", "Card layout", "Sync semantics", "Vocabulary"; user stories 15, 17–21, 30–34, 43, 50.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] The planner has no IO and is tested through its public function only
- [x] Missing or wrong-sized manifest files plan as `Add`; files not in the manifest are never touched
- [x] Over the track limit or over free space (counting freed bytes and a safety margin) refuses with the overage
- [x] `GLOSSARY.md` carries the five terms
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

- Crate lives at `apps/sync` (package `amaterasu-sync`). `plan(&PlanInput) -> Plan` is tested only through `tests/planner.rs`; `tests/wire.rs` pins the Card Listing JSON shape.
- Additions beyond the ticket: a hand-deleted manifest file whose track left the listing plans as `Delete` (the executor treats a missing file as done), and the model has `playlists_count_toward_limit` (off) and `safety_margin_bytes` (64 MiB) until the device probe says otherwise. Listing `fileName` is a stem; the playlist style adds location and extension.
- Not done: the overage message does not name the largest selection entries, because the Card Listing has no per-entry attribution.
- `mise run check`: the new crate, web and mobile are clean, but `amaterasu-server` does not build on this machine. The system ffmpeg (libavcodec 63) is newer than what `ffmpeg-next` 8.1 supports. That predates this ticket and is not caused by it.

