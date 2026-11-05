# 02: Offline plays are kept and replayed

**What to build:** A scrobble that gets no response waits in the Outbox, stamped with the account that made it, and is sent by itself once the server can be reached, landing at the time it happened. Source: `spec.md`, "Web: the Outbox", "What enters the Outbox", "Scrobbles" and "Replay".

A state class owns replay, with connectivity, visibility, timer and senders injected, in the shape of `SessionRecheck` but separate from it. That class runs only during a stale session, and a mid-session outage must replay too. The protected shell starts it and tells it the current user.

Triggers are launch, a connectivity transition to online, the tab becoming visible, and a 30 second timer while the tab is visible, and only while entries wait for the current user. One replay runs at a time, oldest first. There is no interface for it.

Every scrobble gets a `clientPlayId`. A live attempt sends no `playedAt`, and a replay sends both. Replay follows the spec's answer table: a 2xx or other 4xx drops the entry, a 401, 5xx or no response keeps it and stops.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] The outbox joins the offline store's interface and in-memory double, with no schema version bump
- [ ] Only a null status queues a scrobble
- [ ] A live attempt sends no `playedAt`, and the replay uses the same `clientPlayId`
- [ ] Each trigger starts a replay, and nothing happens with no entries for this account
- [ ] A hidden tab does not tick
- [ ] One replay runs at a time, oldest first
- [ ] Each row of the answer table behaves as specified
- [ ] Another account's entries stay on the device and are not sent
- [ ] Sign-out and clear-all leave entries alone
- [ ] In the browser, plays during a real outage land in `track_plays` at their real times, once the server returns, with no action
- [ ] In the browser, a mid-session outage with `navigator.onLine` true replays too
- [ ] `mise run check` is at 0 errors and 0 warnings
