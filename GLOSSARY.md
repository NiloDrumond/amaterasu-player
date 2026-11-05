# Amaterasu Player

A self-hosted music player. This glossary covers the language of listening without a connection, where the device holds its own copy of part of the library.

## Language

### Offline

**Download**:
A track's audio held on the device, playable with no server. It belongs to the device, not to an account, so it outlives signing out.
_Avoid_: Cached track, saved track, offline track

**Download Group**:
The album or playlist a listener asked to have on the device. It records what was asked for, so it can be partly downloaded: `2 of 76` is a group with 74 tracks still to fetch.
_Avoid_: Album download, batch

**Single**:
A Download the listener asked for on its own, outside any Download Group. Removing a group never removes a Single.
_Avoid_: Loose track, ungrouped track

**Offline Library**:
Everything on the device a listener can browse with no server: the Download Groups and Singles, as they were when downloaded. It is not a mirror of the server's library.
_Avoid_: Local library, library cache

**Outbox**:
The plays and favourite changes waiting on the device until the server can be reached. Each entry belongs to the account that made it, and only that account can send it.
_Avoid_: Sync queue, pending queue, offline queue
