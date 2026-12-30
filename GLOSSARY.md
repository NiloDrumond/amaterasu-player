# Amaterasu Player

A self-hosted music player. This glossary covers the language of listening without a connection, where the device (or a Card) holds its own copy of part of the library.

## Language

### Connection

**Server**:
One Amaterasu installation, known by an identity it keeps for life rather than by its address. One Server can be reachable at several addresses, such as a LAN address and a domain. Track ids, Accounts, Downloads and the Outbox only mean something on the Server they came from.
_Avoid_: Instance, host, backend, server URL. The one exception is `instanceId`, the wire name of the Server's identity in `GET /api/server`.

**Server address**:
Where the app finds its Server, saved on the device with the identity that answered there. Changing it to another address of the same Server keeps everything; changing it to a different Server first clears the Downloads, the Outbox and the session. Only the app has one: the browser talks to the Server that served it.
_Avoid_: Server URL, API base, endpoint, host

**Media token**:
A short-lived key the app adds to media URLs as `?token=`, because `<audio>` and `<img>` cannot send a session. Minted for one session, it opens every stream, download and cover for up to six hours, and stops working when that session ends.
_Avoid_: Stream token, signed URL, media key

### Listening

**Account**:
A person's identity on the server, the one that owns their plays and favourites. A device can be signed in to different accounts in turn.
_Avoid_: User, profile

**Play**:
One listen to a track that lasted long enough to count, credited to an account at the moment it happened. Plays drive play counts and the home page's sections.
_Avoid_: Listen, stream

**Scrobble**:
Telling the server about a Play. A Play is scrobbled once, but may be sent more than once when an answer is lost.
_Avoid_: Play report, play event

### Offline

**Download**:
A track's audio held on the device, playable with no server. It belongs to the device and its Server, not to an Account, so it outlives signing out but not a switch to a different Server.
_Avoid_: Cached track, saved track, offline track

**Download profile**:
The format new Downloads are fetched in: `MP3 320` by default, `Opus 128`, or `Original`. A Download keeps the profile it was fetched with; changing the setting re-downloads nothing. Streaming always plays `Original`.
_Avoid_: Download quality, transcode setting

**Device setting**:
A choice made once per device, not per Account, so it outlives signing out. The Download profile, Wi-Fi only and the Server address are device settings; an Account preference such as table columns is not.
_Avoid_: Local preference, app setting

**Wi-Fi only**:
A Device setting of the app, on by default: Downloads wait while the device is on cellular, and one in progress stops and goes back to the queue, keeping its place. Any other network, or one the device cannot name, lets them run. The browser neither shows nor enforces it.
_Avoid_: Cellular downloads, data saver, metered mode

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

### Card sync

**Card**:
A storage medium for a portable player with no network, such as the Echo Nano's microSD card, that `amaterasu-sync` keeps in step with part of one Account's library on one Server. It is not a device in the app's sense: it has no session, no Outbox and no Downloads.
_Avoid_: Device, SD card, target

**Player model**:
The named set of rules a Card follows. `echo-nano` is the first: an 8,192-track limit, FAT32/exFAT path rules, and its M3U style. New players are new models, not new code paths.
_Avoid_: Device type, player profile

**Card Selection**:
The list of sources whose tracks belong on the Card. Each entry is an album collection, a playlist, favourites, an album or an artist. It is saved on the Card.
_Avoid_: Sync list, card contents

**Card Listing**:
The Server's answer for a Card Selection: every resolved track with its card path, content version and estimated size, plus every selected playlist as an ordered list of track ids.
_Avoid_: Card plan, resolved selection

**Card Manifest**:
The tool's record, on the Card, of every file it wrote, with that file's track id, card path, content version, size and write time. Files absent from the Card Manifest are not the tool's and are never touched.
_Avoid_: Index, database, card state
