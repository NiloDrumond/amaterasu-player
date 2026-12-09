# 02: Sign in and browse from `https://localhost` with a bearer session

**What to build:** A dev build of the web bundle served at `https://localhost`, pointed at a Server on another origin, lets a listener sign in, stay signed in across a reload, browse the library, and get sent back to the login screen when the session expires or is revoked. The web deployment, where the API base is empty, behaves byte-for-byte as it does today. Source: `spec.md`, "Server: how a request is authenticated", "Server: sign-in and sign-out", "Server: CORS", and under "Web client": "Session credential", "API client" and "Walkthrough setup".

**Server.** As a prefactor, the session extractor stops reading the cookie inline. It picks its credential with a pure function over the request parts: the cookie first, then `Authorization: Bearer <session id>`. The first credential present decides, so a later form is not tried when an earlier one is present but invalid. A malformed `Authorization` header counts as absent. Leave room for the media token that ticket 03 adds third. Every credential ends in the existing session validation. Give the missing-session error a name that no longer says "cookie". Sign-in takes an optional `client` field, and with `"client":"app"` the session id is returned in the response body. The cookie is set either way. The CORS layer always allows `https://localhost` without credentials, whatever `CORS_ALLOWED_ORIGINS` says. Configured origins keep their credentials, as today. `Authorization` joins `Content-Type` in the allowed headers for every allowed origin.

**Web.** Cross-origin mode means the API base is not empty, and everything below depends on it. A credential store interface comes with a local-storage implementation; P6b adds the `@capacitor/preferences` one. In cross-origin mode:
- sign-in sends `{"client":"app"}` and stores the returned session id
- sign-out and a definite 401 from the current-user check clear it
- `api()` adds the bearer header while a credential is held

A cold start with no connection keeps the credential, so the offline guard can still open Downloads. A dev build can take its API base from a dev-only setting at startup.

Media does not work yet. That is ticket 03.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Credential order unit tests: cookie before bearer, a present but invalid cookie is not followed by a bearer check, a malformed `Authorization` header counts as absent
- [x] Sign-in unit test: the session id is in the body only with `"client":"app"`
- [x] CORS unit tests, sending a preflight through the layer in memory: `https://localhost` is allowed without credentials, both with no origins configured and with some configured; configured origins keep credentials; `Authorization` is allowed
- [x] The missing-session error is renamed and still answers 401
- [x] `api.test.ts`: the bearer header is sent in cross-origin mode while a credential is held, and never with an empty base
- [x] Credential store tests: kept on sign-in, cleared on sign-out and on a definite 401, kept on an unreachable Server
- [x] A bearer request to sign-out ends the session on the Server
- [x] In the browser, the bundle at `https://localhost` signs in to a Server on another origin, keeps the session across a reload, and browses the library
- [x] With an empty API base, sign-in requests and responses are unchanged and no credential is stored
- [x] `mise run check` is at 0 errors and 0 warnings

**Verified:** the browser box was checked locally: `VITE_DEV_API_BASE=http://127.0.0.1:8080 bun run build --mode development`, served by nginx at `https://localhost` with a self-signed cert, driven by headless Chrome with a throwaway profile against a local Server. Sign-in kept a credential, a reload stayed signed in, `/albums` listed the library, and deleting the session on the Server sent the next load to `/login` with the credential cleared. Covers answered 401, as expected until ticket 03. A curl run confirmed a bearer sign-out deletes the session row.
