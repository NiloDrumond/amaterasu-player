# 05: Gateway errors queue like no response

**What to build:** A live scrobble or favourite change answered 502, 503 or 504 is queued in the Outbox exactly as one that got no response: the play waits, the heart stays, and no toast shows. Replay already keeps the entry and stops on these. A plain 500 still behaves as today. The status list is shared with the auth guard's `isGatewayFailure`, not repeated. Source: `spec.md`, "What enters the Outbox"; defect 1 in `docs/outbox-checklist.md`.

**Blocked by:** 04

**Status:** ready-for-agent

- [ ] A live scrobble answered 502, 503 or 504 is queued with its client id and time
- [ ] A live favourite answered 502, 503 or 504 keeps the heart, is queued, and shows no toast
- [ ] A live scrobble or favourite answered 500 is not queued, and the favourite reverts and toasts
- [ ] A replay answered 502, 503 or 504 keeps the entry and stops
- [ ] The gateway statuses are read through one shared helper
- [ ] In the browser, with a proxy answering 502 for a stopped server, a play and a favourite are queued and reach the database once the server returns
- [ ] `mise run check` is at 0 errors and 0 warnings
