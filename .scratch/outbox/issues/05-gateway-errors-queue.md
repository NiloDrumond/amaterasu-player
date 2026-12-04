# 05: Gateway errors queue like no response

**What to build:** A live scrobble or favourite change answered 502, 503 or 504 is queued in the Outbox exactly as one that got no response: the play waits, the heart stays, and no toast shows. Replay already keeps the entry and stops on these. A plain 500 still behaves as today. The status list is shared with the auth guard's `isGatewayFailure`, not repeated. Source: `spec.md`, "What enters the Outbox"; defect 1 in `docs/outbox-checklist.md`.

**Blocked by:** 04

**Status:** resolved

- [x] A live scrobble answered 502, 503 or 504 is queued with its client id and time
- [x] A live favourite answered 502, 503 or 504 keeps the heart, is queued, and shows no toast
- [x] A live scrobble or favourite answered 500 is not queued, and the favourite reverts and toasts
- [x] A replay answered 502, 503 or 504 keeps the entry and stops
- [x] The gateway statuses are read through one shared helper
- [x] In the browser, with a proxy answering 502 for a stopped server, a play and a favourite are queued and reach the database once the server returns
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

**2026-12-04, implementation.** `isServerUnreachable(status)` in `apps/web/src/lib/utils/gateway-failure.ts` reads null or a 502, 503 or 504 as no response, and both the auth guard and the Outbox use it, so the status list lives in `isGatewayFailure` alone. `Outbox.scrobble` and `Outbox.favorite` queue on it in place of `status === null`. Replay already kept and stopped on any 5xx; its test table now covers 504 too. Tests in `outbox.test.ts`: a live scrobble and favourite answered null, 502, 503 or 504 is queued with no error, and one answered 500 is not, and the favourite reverts with its error.

**2026-12-04, browser walk.** Walked in `docs/outbox-checklist.md`, "Gateway errors (ticket 05)", against image `525979993f5a` built from `eb74aa0`, behind a proxy answering 502 for the stopped app. The play and the favourite were queued with no toast and reached `track_plays` and `track_favorites` at 12:38:26 once the app returned. Defect 1 is marked fixed.
