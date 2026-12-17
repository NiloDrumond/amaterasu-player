# Cross-origin auth (P6a)

**Status:** resolved

Builds the P6a section of `docs/android-app-design.md` and follows `docs/adr/0002-app-auth-bearer-sessions-and-media-tokens.md`.

## Problem Statement

The packaged Android app will load the web bundle from `https://localhost` and talk to the listener's Server at its own address, so every request it makes is cross-site. Today none of them can be authenticated. The session cookie is `SameSite=Lax`, so the browser never sends it cross-site. The Server's CORS layer allows only the origins in `CORS_ALLOWED_ORIGINS`, and only the `Content-Type` header. `<audio>` and `<img>` fetch the stream, the downloads and the covers themselves, and they cannot carry a header. So a listener who signs in to the app would get a login that does not stick, a library that answers 401, and silent audio: `MediaElementSource` turns a cross-origin element without CORS approval into silence rather than an error.

The app also has no way to tell, before signing in, whether an address is an Amaterasu Server at all, or whether it is the same Server it knew before under a different address. P6b's onboarding and "Change server" need that answer, and the Downloads and the Outbox only mean something on the Server they came from.

All of this can and should be proven without a phone, before any Capacitor work starts.

## Solution

The Server accepts the session in two more forms, and the web client uses them only when it talks to a Server on another origin.

- The API accepts `Authorization: Bearer <session id>` when there is no cookie. Signing in with `{"client":"app"}` returns the session id in the body. The browser's sign-in never asks for it, so its HttpOnly cookie keeps its protection.
- `/stream`, `/download` and `/covers` also accept `?token=`, a short-lived **media token** minted for the session. One token covers every track, cover and lockscreen artwork, and it stops working when the session ends.
- CORS always allows `https://localhost`, without credentials, alongside the configured origins.
- A public `GET /api/server` says the Server is Amaterasu, and gives its lifelong `instanceId` and its version.

On the client, when the API base is not empty, the API client sends the bearer header and `mediaUrl()` adds the media token. Every caller of `mediaUrl()` gets authenticated media without a change. When the API base is empty, which is the web deployment, nothing changes: same cookie, same URLs, same ETags and caches.

A track whose token runs out while it plays is fetched again with a fresh token and resumes where it was, once.

The work is verified from a browser serving the bundle at `https://localhost` against a real Server on another origin, the same arrangement the app will be in.

## User Stories

1. As a listener using the app, I want to sign in to my Server from the app, so that I can reach my library from my phone.
2. As a listener using the app, I want to stay signed in when the app restarts, so that I do not type my password every time I open it.
3. As a listener using the app, I want my library pages to load from my Server, so that browsing works the same as in the browser.
4. As a listener using the app, I want tracks to play with sound, so that the app is a music player and not a silent one.
5. As a listener using the app, I want the visualizer to keep working on streamed tracks, so that the app looks the way the browser does.
6. As a listener using the app, I want album covers and artwork to show, so that I can find albums by sight.
7. As a listener using the app, I want lockscreen and notification artwork to load, so that the system media controls show what is playing.
8. As a listener using the app, I want downloads to fetch their audio and covers, so that I can download albums from the app.
9. As a listener using the app, I want seeking inside a streamed track to work, so that Range requests reach my Server authenticated.
10. As a listener using the app, I want a track I paused for hours to play again when I press play, so that an expired media token does not skip it or stop the queue.
11. As a listener using the app, I want a track that truly cannot play to still be skipped as it is today, so that one expired-token retry does not turn into a loop.
12. As a listener using the app, I want scrobbles and favourites to reach my Server, so that my plays and hearts count from the phone.
13. As a listener using the app, I want the Outbox to replay to my Server with my session, so that offline plays from the app are not lost.
14. As a listener using the app, I want signing out to end my session on the Server, so that a lost phone cannot keep playing my library.
15. As a listener using the app, I want media URLs to stop working once I sign out, so that a URL copied from the app is not a key to my library.
16. As a listener using the app, I want an expired or revoked session to send me to the login screen, as the browser does, so that I know I need to sign in again.
17. As a listener using the app, I want my session to survive a cold start without a connection, so that the offline guard can still open my Downloads.
18. As a listener in the browser, I want signing in to behave exactly as it does today, so that nothing in the web deployment regresses.
19. As a listener in the browser, I want my session to stay in an HttpOnly cookie only, so that a script on the page can never read it.
20. As a listener in the browser, I want stream, download and cover URLs unchanged, so that my browser's cache and the Server's ETags keep working.
21. As a listener in the browser, I want no extra request for a media token, so that the web build pays nothing for the app's needs.
22. As a Server operator, I want the app to work without adding anything to `CORS_ALLOWED_ORIGINS`, so that forgetting a setting cannot produce silent audio.
23. As a Server operator, I want my configured CORS origins to keep their current behaviour, so that an existing cross-origin setup still works.
24. As a Server operator, I want `https://localhost` allowed without credentials, so that a page served there can never ride a browser's cookie for my Server.
25. As a Server operator, I want media tokens kept out of my access logs, so that the logs do not hold working links to my library.
26. As a Server operator, I want the media token signed with a secret the Server makes itself, so that there is no new setting to configure or rotate.
27. As a Server operator, I want the upgrade to apply to a running database without downtime, so that adding the Server identity is a safe migration.
28. As a Server operator, I want the Server's `instanceId` to stay the same across restarts, upgrades and address changes, so that apps keep recognising it.
29. As a listener setting up the app (P6b), I want to know before signing in whether an address is an Amaterasu Server, so that onboarding can tell "can't reach it" from "not Amaterasu".
30. As a listener changing the address in the app (P6b), I want the app to recognise the same Server at a new address, so that my Downloads and Outbox are kept.
31. As a listener changing the address in the app (P6b), I want the app to notice a different Server, so that it can ask before clearing Downloads and Outbox that mean nothing there.
32. As a listener setting up the app (P6b), I want the Server's version available before signing in, so that the app can warn when the Server is too old for it.
33. As a third-party client author, I want to authenticate with a bearer session, so that I can use the API without a cookie jar.
34. As a developer, I want to run the web bundle at `https://localhost` against a deployed Server, so that I can prove cross-origin auth before building an APK.

## Implementation Decisions

### Server: how a request is authenticated

- The session extractor reads, in order: the session cookie, then `Authorization: Bearer <session id>`, then a media token in the `token` query parameter. The first one present decides; a later form is not consulted when an earlier one is present but invalid. All three end in the existing session validation, so expiry, `MAX_USER_SESSIONS` and the cleanup task apply unchanged.
- The media token is accepted only on the stream, download and cover routes. On any other route `?token=` is ignored, and the request is unauthenticated unless a cookie or bearer header is present.
- A missing credential still produces the existing missing-session error and a 401. The error's name should stop saying "cookie" now that three forms exist.

### Server: sign-in and sign-out

- The sign-in body gains an optional `client` field. With `"client":"app"`, the response body carries the session id. Without it, the body stays as it is today. The cookie is set in both cases, which costs the app nothing because a cross-site cookie is never stored or sent.
- Sign-out already works from any credential that resolves a session, so it needs no change. Deleting the session invalidates every media token minted for it.

### Server: media token

- `POST /api/auth/media-token` is a protected route. It answers `{ token, expiresAt }` for the calling session.
- The token is an HMAC over `(session id, exp)` with a 6-hour TTL. The session id itself never appears in the token, so it never sits in a URL or a log line. The token carries the account id, `exp` and the MAC. Validation checks the MAC and `exp`, then finds the live session of that account the MAC was made for, among at most `MAX_USER_SESSIONS`. An expired `exp`, a bad MAC, and a session that no longer exists all answer 401.
- Mint and verify are a pure module, taking the secret and the clock as inputs, so they are tested without a database or a request.
- The HMAC secret is random, generated once, and stored in the database beside the Server identity. There is no environment variable for it. Rotating it would invalidate every outstanding media token and nothing else.

### Server: CORS

- `https://localhost` is always allowed, whatever `CORS_ALLOWED_ORIGINS` says, and it never gets `Access-Control-Allow-Credentials`.
- Configured origins keep credentials, as today.
- `Authorization` joins `Content-Type` in the allowed request headers for every allowed origin.
- The media routes answer with `Access-Control-Allow-Origin` for allowed origins, so a `crossorigin="anonymous"` `<audio>` or `<img>` is approved and `MediaElementSource` outputs sound. Range requests and their response headers (`Content-Range`, `Accept-Ranges`, `Content-Length`) must be readable cross-origin.

### Server: identity

- A **Server** (see `GLOSSARY.md`) keeps one identity row: a random `instanceId` UUID and the media-token secret. The migration creates the row when it is missing, so the change is backward compatible and safe on the production database. The row is never regenerated.
- `GET /api/server` is public and rate limited like the sign-in route. It answers `{ product: "amaterasu", instanceId, version }`, where `version` is the version the Server was built as.

### Logs

- nginx's access log records the request with any `token` value replaced. The Rust server must not log a media URL's query string either.
- Client-side logging that sends a media URL to the Server's client-log endpoint scrubs `token` the same way.

### Web client

- **Cross-origin mode** means the API base is not empty. Every behaviour below is gated on it. With an empty base, no header is added, no token is minted, and URLs are byte-for-byte what they are today.
- **Session credential.** In cross-origin mode, sign-in sends `{"client":"app"}` and keeps the returned session id in a small credential store. The store is an interface: P6a ships a browser implementation backed by local storage for the walkthrough, and P6b adds the one backed by `@capacitor/preferences`. Sign-out, and any definite 401 from the current-user check, clears it.
- **API client.** In cross-origin mode, the `api()` helper adds `Authorization: Bearer <session id>` when a credential is held. Everything else about it, including how it reads statuses and unreachable servers, is unchanged.
- **Media token holder.** In cross-origin mode, after sign-in and when the protected layout loads with a session, the client mints a media token and keeps it in memory with its expiry. It refreshes at half-life, and also on demand when one is missing or expired. Failing to mint because the Server is unreachable is not an error: offline, media plays from Downloads.
- **`mediaUrl()`.** In cross-origin mode, it appends the current token to the Server's media paths (stream, download, covers), using `?` or `&` as the path needs. It leaves absolute, protocol-relative and `data:` URLs alone, as today. It stays synchronous; when no token is held it returns the URL without one. Call sites do not change.
- **Expiry mid-track.** An element error can't show the status, so in cross-origin mode a playback error on a remote, not local, URL is first treated as a possible expired token: the player refreshes the token, resolves the current track's URL again and resumes at the same position. It does this once per track, and only again once the track has played since (a track that started on a stale token must not lose its retry). If the retry also fails, the existing playback-error behaviour takes over: skip to the next track, or stop at the end of the queue. Local Downloads and the web deployment go straight to the existing behaviour.
- **Walkthrough setup.** A dev build can take its API base from a dev-only setting at startup, so the bundle can be served at `https://localhost` against a deployed Server. P6b's onboarding replaces this with the address the listener types.

## Testing Decisions

A good test checks behaviour through a public interface, with expected values taken from this spec rather than worked out the way the code does.

- **Media token (server, unit).** A minted token verifies for its session. It fails after `exp`, with a tampered `exp`, account or MAC, under another secret, and against a different session of the same account. The TTL is 6 hours. Prior art: the unit tests beside `transcoding/` modules.
- **Credential order (server, unit).** Cookie before bearer before token. A media token counts only on the media routes. A malformed `Authorization` header is treated as absent. Written against whatever pure function picks the credential from the request parts, with no database.
- **Sign-in body (server, unit).** The session id is in the body only with `"client":"app"`.
- **CORS (server, unit).** The built CORS layer allows `https://localhost` without credentials, with no origins configured and with some configured. It keeps credentials for configured origins and allows `Authorization`. Tested by sending a preflight request through the layer in memory.
- **`mediaUrl()` (web, unit).** Extends `config.test.ts`: no token when the base is empty; the token on stream, download and cover paths when the base is set; `&` when a query is already present; no token on absolute and `data:` URLs; no token when none is held.
- **API client (web, unit).** Extends `api.test.ts`: bearer header in cross-origin mode with a credential held, never with an empty base.
- **Token holder (web, unit).** Mint on start, refresh at half-life, mint on demand when expired, and an unreachable Server leaves the holder empty without throwing. Prior art: `session-recheck.test.ts` for timers.
- **Expiry mid-track (web, unit).** Extends `player-playback-error.test.ts`: in cross-origin mode a remote track's first error retries at the same position, and a second error skips. A local track skips at once. With an empty base it skips at once.
- **Credential store (web, unit).** Kept on sign-in, cleared on sign-out and on a definite 401. Prior art: `auth-service.test.ts`, `offline-identity.test.ts`.

The repo has no DB-backed handler tests, and this spec adds none. Session lookup by MAC, sign-out invalidating tokens, `GET /api/server`, the migration on an existing database and the scrubbed access log are checked against a real Server in a walkthrough recorded in `docs/cross-origin-auth-checklist.md`. That walkthrough serves the bundle at `https://localhost` against a deployed Server and covers: sign-in; a reload that keeps the session; browsing; playback with sound and the visualizer; seeking; covers; a download; a scrobble; a favourite; Outbox replay; an expired token mid-track (forced with a short TTL in a dev build); sign-out ending media access; and the browser deployment unchanged.

## Out of Scope

- The Capacitor project, `@capacitor/preferences`, and anything that needs a phone. That is P6b.
- Onboarding, the server address screen, "Change server", clearing Downloads and the Outbox on a different Server, and the minimum-version warning. P6a provides `GET /api/server` for them; P6b builds them.
- The download profile, Wi-Fi only, `fetchInto`, and orphan reconciliation. These are P6b.
- Per-resource signed URLs, the native HTTP bridge, and `SameSite=None` cookies, all rejected in ADR 0002.
- Rotating the media-token secret, and any admin UI for the Server identity.
- Changing the streaming profile from `Original`.
- Release CI. That is P6c.

## Further Notes

- A leaked media URL gives access to all media for up to 6 hours, or until the session ends. ADR 0002 accepts this, and log scrubbing is how it is contained.
- In the app, covers get a new URL every time the token refreshes, so the WebView's HTTP cache misses for them about every 3 hours. This is accepted. Downloaded covers come from IndexedDB and are not affected.
- The minimum Server version P6b warns about is the release that ships this spec.
- The term **media token** is new. If it settles, it belongs in `GLOSSARY.md` under Connection.

## Comments

- Review fixes after tickets 01-04: a media token that expires while the track sits paused is retried too, and the retry mints a new token (`MediaTokenHolder.renew()`) instead of trusting the device clock; with no token to be had it falls through to the normal skip. `GET /api/server` has its own rate-limit bucket with sign-in's limits. An unknown `client` value signs in as the browser. `MEDIA_TOKEN_TTL_SECS` is read through `config.rs`.
- The nginx error log is not scrubbed: nginx has no `log_format` for it, and silencing it would hide real errors. The residual risk is noted in `infra/docker/nginx.conf`.
- Follow-ups, not fixed here:
  - ~~`GET /api/server` reports `CARGO_PKG_VERSION`, which is always `0.1.0`.~~ Done ahead of P6b: the Docker build takes `AMATERASU_VERSION` from the release workflow (the tag's version, or the last tag plus `+g<sha>` on branch builds), and `apps/server/src/version.rs` falls back to the Cargo version without it.
  - Client logs still post to same-origin `/api/client-logs`, so the app's logs never reach the Server. P6b should route them to the Server's address.
  - The session id lives in `localStorage` until P6b's `@capacitor/preferences` store replaces it.
- 2026-12-14: closed by Nilo after the walkthrough (ticket 05).
