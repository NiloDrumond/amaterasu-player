# Bearer sessions and session-scoped media tokens for the packaged app

The packaged app is served from `https://localhost`, so every request to the Server is cross-site and the `SameSite=Lax` session cookie is never sent. `<audio>` and `<img>` make their own requests and cannot carry headers. We kept sessions as the only credential: the app's API calls send the session id as `Authorization: Bearer`, and media URLs carry `?token=`, an HMAC over `(session_id, exp)` with a 6-hour TTL, refreshed at half-life and checked against a live session. Login returns the session id in the body only when the client asks for it, so the browser's HttpOnly cookie keeps its protection. The Server always allows `https://localhost` in CORS, without credentials. The browser build is same-origin and changes in no way.

## Considered Options

- **Per-resource signed URLs** over `(track_id, profile, session_id, exp)`. A leaked URL unlocks one track instead of all media, but every track, every cover and the lockscreen artwork would need a minting round trip first.
- **Capacitor's native HTTP bridge.** Handles cookies and avoids CORS, but buffers whole responses, so Range requests and `<audio>` playback break.
- **`SameSite=None` cookies.** These are third-party cookies, and Chromium's WebView increasingly blocks them.
- **Documenting `https://localhost` as a `CORS_ALLOWED_ORIGINS` value to add.** Forgetting it fails silently, and the `MediaElementSource` trap turns the failure into silent audio.

## Consequences

- A leaked media URL gives access to all media for up to 6 hours, or until the session ends. Access logs must scrub `token`.
- If a token expires partway through a track, the player re-resolves the URL with a fresh token and resumes at the same position, once.
