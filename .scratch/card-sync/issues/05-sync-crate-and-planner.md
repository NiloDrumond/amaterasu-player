# 05: The `amaterasu-sync` crate and its planner

**What to build:** A new workspace crate `amaterasu-sync` (library + binary, under `apps/` or `tools/` as fits the workspace) with the client-side model: Card Listing types matching the API sketch, the Card Manifest and Card binding (`.amaterasu/` JSON, schema version), the Card Selection, and the `echo-nano` Player model (8,192-track limit, playlist style as configuration: location, extension, separator, relative base, BOM). The **planner** is a pure function of (Card Listing, Card Manifest, files observed on the Card, Player model, free space) returning `Add`/`Replace`/`Move`/`Delete`/`WritePlaylist`/`DeletePlaylist` actions and a budget check that names the overage. Add the spec's vocabulary (Card, Player model, Card Selection, Card Listing, Card Manifest) to `GLOSSARY.md`. Source: `spec.md`, "Modules", "Card layout", "Sync semantics", "Vocabulary"; user stories 15, 17–21, 30–34, 43, 50.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] The planner has no IO and is tested through its public function only
- [ ] Missing or wrong-sized manifest files plan as `Add`; files not in the manifest are never touched
- [ ] Over the track limit or over free space (counting freed bytes and a safety margin) refuses with the overage
- [ ] `GLOSSARY.md` carries the five terms
- [ ] `mise run check` is at 0 errors and 0 warnings

## Comments
