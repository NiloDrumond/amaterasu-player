# 03: Covers are stored per album and shown offline

**What to build:** Every Download stores its album's cover, Singles included, and a resolver gives the stored cover first and the remote URL otherwise. The player bar, queue drawer, focused player, Media Session and the Downloads pages all use it, so artwork does not depend on the HTTP cache. Source: `spec.md`, "Covers".

Covers keep the existing `album:{uuid}` key, so covers already stored stay valid and the schema does not change. A playlist group uses the cover of its first track's album. A cover failure never fails a download.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] A single-track download stores its album's cover, once
- [ ] A resolver returns the local URL first, the remote URL otherwise, and the remote URL if the store throws
- [ ] Object URLs are revoked when no longer shown
- [ ] All the surfaces above use the resolver
- [ ] A playlist group shows its first track's album cover
- [ ] In the browser, with the server down and the HTTP cache cleared, the player bar and Downloads pages show artwork, and the cover request log is empty
- [ ] `mise run check` is at 0 errors and 0 warnings
