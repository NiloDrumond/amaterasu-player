# 07: A playlist can be downloaded and updated

**What to build:** The playlist page gains a download control. Pressing it records a `playlist:{uuid}` group and downloads its tracks. Pressing it again on a changed playlist is the same action as Resume: it fetches new tracks, and tracks that left go through the removal rule. There is no background sync. Source: `spec.md`, "Resume and playlist update".

`enqueueAlbum` is album-only today, and needs to take any group.

**Blocked by:** 06

**Status:** ready-for-agent

- [ ] A playlist downloads as a group, with its tracks in playlist order
- [ ] Pressing again after a track was added fetches only that track
- [ ] Pressing again after a track was removed deletes it, unless something else wants it
- [ ] A playlist group plays with the playlist as its origin
- [ ] A track in both a playlist and an album group is fetched once
- [ ] In the browser, a playlist downloads, then plays with the server down
- [ ] `mise run check` is at 0 errors and 0 warnings
