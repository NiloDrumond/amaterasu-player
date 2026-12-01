# 03: Covers are stored per album and shown offline

**What to build:** Every Download stores its album's cover, Singles included, and a resolver gives the stored cover first and the remote URL otherwise. The player bar, queue drawer, focused player, Media Session and the Downloads pages all use it, so artwork does not depend on the HTTP cache. Source: `spec.md`, "Covers".

Covers keep the existing `album:{uuid}` key, so covers already stored stay valid and the schema does not change. A playlist group uses the cover of its first track's album. A cover failure never fails a download.

**Blocked by:** 01

**Status:** resolved

- [x] A single-track download stores its album's cover, once
- [x] A resolver returns the local URL first, the remote URL otherwise, and the remote URL if the store throws
- [x] Object URLs are revoked when no longer shown
- [x] All the surfaces above use the resolver
- [x] A playlist group shows its first track's album cover
- [ ] In the browser, with the server down and the HTTP cache cleared, the player bar and Downloads pages show artwork, and the cover request log is empty
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

Implemented. The queue stores a track's album cover under `album:{uuid}` once its bytes land, through one deduplicated store shared with the album group, so an album's tracks and its group fetch the cover once. A cover failure is swallowed, and a failed track fetches no cover. `resolveCoverUrl` in `offline/resolve-cover-url.ts` gives the stored cover first and the remote URL otherwise, including when the store throws. `ShownCover` owns the object URL and revokes it once replaced or cleared, and `useCoverUrl` / `cover-image.svelte` wire it into the player bar, queue drawer, focused player, Media Session, the Downloads rows, and the track list's album cell and mobile row, which the group page uses. A group's summary carries its stored cover, or else the album of its first track on the device, which is how a playlist group gets one.

The Capacitor Media Session target keeps the remote URL: the native plugin fetches artwork itself and cannot read a `blob:` URL. Offline lockscreen artwork in the packaged app is left to P6.

Seams were picked by the implementing agent without a confirmation round: the queue against the memory stores, `resolveCoverUrl`, `ShownCover`, and `summarizeLibrary`. The Svelte wiring has no unit test.

The browser row is still open, deferred to ticket 09's walk: Claude in Chrome was not connected when this was built.
