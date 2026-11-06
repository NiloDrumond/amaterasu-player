# Downloads view

**Status:** ready-for-agent

## Problem Statement

A listener can download a track or an album, but cannot see what is on the device. There is no page that lists downloads, no way to remove an album in one action, and no way to tell how much space they use.

Offline, the app is nearly a dead end. Album and playlist pages show the offline panel, and that panel points nowhere. After a cold launch with no server, the restored player queue is the only way to reach a downloaded track, so a listener with an empty queue can reach nothing. No track list is on screen, so the visualizer has nowhere to draw.

Playlists cannot be downloaded at all. Offline artwork only appears if the browser happens to have it cached, and a track downloaded on its own stores no cover. A download that hits a brief network failure gives up on the first attempt, and a killed album download leaves no way to see what is missing.

## Solution

A Downloads page, reachable from the sidebar and from the offline panel, lists every Download Group and the Singles, and works with no server. Opening one shows a track list that plays offline. Each group shows how much of it is on the device, and a partly downloaded group can be resumed once the server is reachable.

A listener can remove a group or clear everything, sees what each group costs in storage, and can download a playlist. Artwork is stored with the download and shown wherever the player draws a cover. Downloads retry on their own after a brief failure.

## User Stories

1. As a listener, I want a Downloads entry in the sidebar, so that I can always find what is on my device.
2. As a listener with no connection, I want the offline panel to link to my downloads, so that being offline is not a dead end.
3. As a listener with no connection, I want the Downloads page to open from a cold launch, so that I can reach my music with an empty player queue.
4. As a listener, I want to see each album and playlist I downloaded with its name, cover, and size, so that I can recognise what is here.
5. As a listener, I want tracks I downloaded on their own grouped under Singles, so that they don't clutter the list of albums.
6. As a listener, I want to open a group and see its tracks, so that I can pick one to play.
7. As a listener with no connection, I want to play from a group's page, so that I can listen without the server.
8. As a listener, I want the visualizer on those rows while a track plays, so that offline listening looks like online listening.
9. As a listener, I want a group to show `2 of 76` when it is only partly on the device, so that I know it is incomplete.
10. As a listener, I want to resume a partly downloaded group, so that I don't have to find the album page again.
11. As a listener, I want a removed track to leave its group partly downloaded, so that I can fetch it again with Resume.
12. As a listener, I want download progress to show on the Downloads page, so that I can follow a running download there.
13. As a listener, I want to remove a whole group in one action, so that I can free its space.
14. As a listener, I want removing an album to keep tracks that a downloaded playlist still lists, so that removing one thing doesn't damage another.
15. As a listener, I want removing a group to keep tracks I downloaded on their own, so that I don't lose something I asked for separately.
16. As a listener, I want removing a group that is still downloading to stop it, so that it doesn't come back.
17. As a listener, I want to see the total space my downloads use, so that I can decide what to remove.
18. As a listener, I want a clear-all action that asks me first, so that I can free everything without an accident.
19. As a listener, I want clear-all to leave my unsent plays and favourites alone, so that freeing space doesn't lose my history.
20. As a listener, I want a download control on a playlist, so that I can take a playlist offline.
21. As a listener, I want to press download on a changed playlist to bring my copy up to date, so that I decide when it changes.
22. As a listener, I want a track removed from a playlist to leave the device on that update, unless something else still wants it, so that my copy matches the playlist.
23. As a listener with no connection, I want the player bar, queue, full-screen player and lockscreen to show artwork, so that the app looks the same offline.
24. As a listener, I want a track downloaded on its own to keep its artwork, so that Singles are not blank.
25. As a listener on a flaky connection, I want a failed track to retry by itself, so that one dropped connection doesn't leave holes in an album.
26. As a listener, I want a track that really doesn't exist not to retry, so that a hopeless download fails quickly.
27. As a listener, I want an old title to stay on a download until I download it again, so that the device doesn't change behind my back.
28. As a listener, I want a download whose track was deleted from the server to keep playing, so that my device doesn't lose music I saved.

## Implementation Decisions

### Language

Terms follow `GLOSSARY.md`: Download, Download Group, Single, Offline Library.

### Routes and placement

- `/downloads` lists the Download Groups and a Singles entry. `/downloads/[groupId]` shows one of them, and Singles has its own fixed id that is never a group's id.
- Both render only from the offline store. Neither calls the server, so neither can fail on an outage.
- The sidebar gains a Downloads link. The offline panel gains a link at the placeholder in `error-panel.svelte`.
- Album and playlist pages keep showing the offline panel. Offline stays downloads-only, and no page gets an offline fallback beyond these two.
- The layout stays compact, using the existing list rows and track list. No hero and no empty-state call to action beyond a line of text.

### Group state

- A Download Group records what was asked for. A group's count is how many of its `trackIds` have a `done` record, over how many it lists.
- The group page lists only tracks on the device. A track that was never fetched has no snapshot, so it cannot be listed.
- A track is a Single if its record has no `groupId` and no group lists it. A track downloaded alone and then as part of an album appears under the album, and returns to Singles if the album is removed.
- Removing one track leaves the group's `trackIds` as they are, so the count drops and Resume can fetch it again.
- Nothing resumes automatically. Unattended downloads would spend data the listener did not choose to spend.

### Resume and playlist update

- Both are the same action: ask the server for the group's current tracks, then enqueue what is missing and save the group's new `trackIds`.
- This needs the server, because tracks never fetched have no snapshot on the device. The action is disabled offline and reports a failure on an outage.
- An album or playlist that answers 404 cannot resume. The group stays, keeps playing, and offers removal only.
- A track that leaves `trackIds` on an update goes through the removal rule below.
- A downloaded playlist is a snapshot. There is no background sync.

### Removal

- Removing a group deletes each member that no other group lists, unless its record has a null `groupId`, which marks a track downloaded on its own. The group record goes next, then its cover unless another group or record still uses it.
- A retried track from a killed album has a null `groupId`, so it survives as a Single. That is the safe direction and is accepted.
- Removing a group cancels its queued and running downloads, and a cancelled download writes no record.
- The existing ordering holds: bytes are deleted before the record, so a failure can be retried and never orphans bytes.

### Clear-all and accounting

- Clear-all asks for confirmation, cancels the queue, deletes all records, groups and covers, and walks the OPFS directory so that stubs from killed downloads go too.
- The outbox is not touched.
- The total comes from what the blob store really holds, not from summing records, so stubs and orphaned bytes cannot hide. A group's size is the sum of its members' recorded bytes, and a track two groups share counts in both.
- There is no quota bar. Browser estimates would not carry over to the packaged app.

### Covers

- Covers are stored per album under the existing `album:{uuid}` key, so covers already stored stay valid and the schema does not change.
- A single-track download stores its album's cover too. A cover failure never fails a download, as today.
- A playlist group uses the cover of its first track's album.
- A cover is removed only once no group and no record refers to it.
- A resolver gives a stored cover's local URL, or the remote URL otherwise, in the same local-first way as `resolveStreamUrl`. The player bar, queue drawer, focused player, Media Session and the Downloads pages use it. Object URLs are revoked when no longer shown.

### Playback origin

- Playing from an album group sets the album as the play's origin, a playlist group the playlist, and Singles no origin. Scrobble contexts therefore match online listening.

### Queue

- A failed download retries with backoff, at most 3 retries, waiting 2, 4, then 8 seconds, when the server gave no response or answered 429 or 5xx. Any other status fails at once.
- A retrying track holds its slot, so it counts against the concurrency of 2.
- The queue's delay is injected, as its other dependencies are.
- Downloads stay on the `original` profile.

## Testing Decisions

A good test exercises external behaviour through a public interface, with expected values taken from this spec rather than recomputed the way the code does.

- **Group state (web, unit).** Partial counts, what counts as a Single, and a removed track leaving the group partial. Fakes: `MemoryOfflineStore`, `MemoryBlobStore`.
- **Removal (web, unit).** A track shared with another group survives, a null `groupId` survives, an unshared one goes, a cover in use survives, and a cancelled download writes no record.
- **Resume and update (web, unit).** Only missing tracks fetch, a track that left goes through the removal rule, a 404 leaves the group intact, and an outage changes nothing.
- **Clear-all (web, unit).** Stored bytes with no record are removed, and the outbox survives.
- **Retry (web, unit).** Retries on no response, 429 and 5xx, none on 404, gives up after 3, and a retry holds its slot. Fake delay.
- **Cover resolver (web, unit).** Local first, remote fallback, a throwing store falls back. Prior art: `resolve-stream-url.test.ts`.

The IndexedDB and OPFS stores have no unit tests by design, so behaviour against the real stores is verified in a browser against the built image, recorded in `docs/downloads-view-checklist.md`, with a real outage, as on `docs/offline-playback-checklist.md`.

## Out of Scope

- The Outbox. See `.scratch/outbox/spec.md`.
- Pause and resume, and byte-level resume through Range requests. Partial OPFS writes are discarded on failure, so a lost transfer costs one track.
- A "download over Wi-Fi only" preference, the persistence recheck, and `CapacitorBlobStore`, all in P6.
- Transcode profile selection for downloads, in P6 as one global setting. `docs/android-app-design.md` makes this a goal of the app, so it is deferred, not dropped.
- Offline fallbacks for library pages, and any mirror of the library.
- Per-account downloads. Downloads belong to the device, and the next account on a device sees them, including the names of private playlists. This is accepted for a self-hosted player with a shared library.
- Automatic refresh of snapshots.
- Browsing downloads with no known user. Downloads stay on the device through sign-out, but `/downloads` sits behind the protected layout, so with no cached user and no server it does not open, and the offline panel shows no link there. The shell and the player assume a user, and an Outbox entry needs an account.

## Further Notes

- Closes open defect 1 in `docs/offline-playback-checklist.md`, and its clear-all note on defect 4.
- `resolveStreamUrl` already falls back to the remote URL when a record's blob is gone, and the queue already skips tracks that fail, so a mixed queue needs no change here.
