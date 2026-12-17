# 03: Media plays cross-origin with a media token, kept out of logs

**What to build:** In cross-origin mode, streamed tracks play with sound and the visualizer. Seeking works, and covers, lockscreen artwork and downloads load. All of them use one short-lived media token in the URL, which stops working when the session ends and never shows up in a log. The web deployment mints no token, and its URLs, ETags and caches are unchanged. Source: `spec.md`, "Server: media token", "Server: CORS" (media routes), "Logs", and under "Web client": "Media token holder" and "`mediaUrl()`".

**Server.**
- **Mint and verify.** A pure module takes the secret (from ticket 01's identity row) and the clock as inputs. It makes an HMAC over `(session id, exp)` with a 6-hour TTL. The token carries the account id, `exp` and the MAC, and never the session id. Verification checks the MAC and `exp`, then finds the live session of that account the MAC was made for, among at most `MAX_USER_SESSIONS`. An expired `exp`, a bad MAC and a session that no longer exists all answer 401.
- **Endpoint.** `POST /api/auth/media-token` is protected and answers `{ token, expiresAt }`.
- **Where tokens count.** The credential picker from ticket 02 accepts `?token=` as the third form, only on the stream, download and cover routes. On any other route it is ignored.
- **CORS.** The media routes answer allowed origins with `Access-Control-Allow-Origin`, so a `crossorigin="anonymous"` `<audio>` or `<img>` is approved and `MediaElementSource` outputs sound. `Content-Range`, `Accept-Ranges` and `Content-Length` can be read cross-origin.
- **Logs.** nginx's access log replaces any `token` value, and the Rust server never logs a media URL's query string.

**Web.** In cross-origin mode only:
- a token holder mints after sign-in and when the protected layout loads with a session
- it refreshes at half-life and mints on demand when the token is missing or expired
- an unreachable Server leaves it empty without throwing

`mediaUrl()` stays synchronous. It adds the current token to stream, download and cover paths, using `?` or `&` as the path needs, and leaves absolute, protocol-relative and `data:` URLs alone. Call sites do not change. Client logs sent to the Server's client-log endpoint have `token` scrubbed.

**Blocked by:** 01, 02

**Status:** resolved

- [x] Media token unit tests: a minted token verifies for its session; it fails after `exp`, with a tampered `exp`, account or MAC, under another secret, and against a different session of the same account; the TTL is 6 hours
- [x] Credential order unit tests: a media token counts only on media routes, after cookie and bearer
- [x] The media routes answer `Access-Control-Allow-Origin` for allowed origins and expose the Range response headers
- [x] `config.test.ts`: no token when the base is empty; the token on stream, download and cover paths when the base is set; `&` when a query is already present; no token on absolute and `data:` URLs; no token when none is held
- [x] Token holder tests: mints on start, refreshes at half-life, mints on demand when expired, and stays empty without throwing when the Server is unreachable
- [x] Neither nginx's access log nor the Rust server's logs contain a `token` value, and client logs scrub it before sending
- [x] The web deployment makes no media-token request
- [x] In the browser at `https://localhost`: a track plays with sound and the visualizer, seeking works, covers and lockscreen artwork load, and an album downloads
- [x] After sign-out, a media URL taken earlier answers 401
- [x] `mise run check` is at 0 errors and 0 warnings

**Verified locally:** the browser box with headless Chrome (throwaway profile) on the dev bundle served by `infra/docker/nginx.conf` at `https://localhost`, against the Server at `http://127.0.0.1:8080`. Sound and the visualizer: the `crossorigin="anonymous"` `<audio>` played from a tokened stream URL and its `AnalyserNode` returned non-zero frequency data (max 255; a CORS-refused source gives all zeros). Seeking: `currentTime` set to 90s kept playing, served by a 206. Covers loaded with a token; `navigator.mediaSession` artwork was a tokened cover URL that fetched 200. A 6-track album downloaded to "Saved". After sign-out the earlier stream URL answered 401. nginx's access log showed `token=REDACTED` for stream, download and cover requests, and the Rust server's log held no `token=`. The production build behind the same nginx made no media-token request and its cover URLs had no token.
