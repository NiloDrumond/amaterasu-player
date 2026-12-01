# 07: A playlist can be downloaded and updated

**What to build:** The playlist page gains a download control. Pressing it records a `playlist:{uuid}` group and downloads its tracks. Pressing it again on a changed playlist is the same action as Resume: it fetches new tracks, and tracks that left go through the removal rule. There is no background sync. Source: `spec.md`, "Resume and playlist update".

`enqueueAlbum` is album-only today, and needs to take any group.

**Blocked by:** 06

**Status:** resolved

- [x] A playlist downloads as a group, with its tracks in playlist order
- [x] Pressing again after a track was added fetches only that track
- [x] Pressing again after a track was removed deletes it, unless something else wants it
- [x] A playlist group plays with the playlist as its origin
- [x] A track in both a playlist and an album group is fetched once
- [ ] In the browser, a playlist downloads, then plays with the server down
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

- `Downloads.downloadPlaylist(id, name, tracks)` records a `playlist:{uuid}` group on the first press and calls `resumeGroup()` once the group exists, so an update re-asks the server, fetches only what is missing and sends tracks that left through the removal rule. `enqueueAlbum` and it share a private `#enqueueGroup`, which takes any group id and cover key. A playlist group's cover key is its first track's `album:{uuid}`.
- A resumed playlist's tracks are stored as plain `TrackResponse` snapshots, without the playlist membership fields.
- The playlist page's control matches the album's. Once the group exists it reads Update, and Saved only when the device matches the playlist as listed.
- Unit tests are in `downloads.test.ts` (`downloadPlaylist`). The origin was already covered in `offline-library.test.ts`.
- The browser criterion is left open. The browser extension was not connected, so it waits for ticket 09's walk.
