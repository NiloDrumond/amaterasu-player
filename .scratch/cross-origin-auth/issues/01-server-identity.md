# 01: Server identity and `GET /api/server`

**What to build:** Before anyone signs in, a client can ask an address whether it is an Amaterasu Server, which one it is, and what version it runs. Each Server gets a lifelong identity that stays the same across restarts, upgrades and address changes. The identity also holds the secret that ticket 03 signs media tokens with. Source: `spec.md`, "Server: identity" and user stories 26–32.

A migration creates the single identity row when it is missing: a random `instanceId` UUID and a random media-token secret. It must be backward compatible and safe on the production database (see the production-safe migrations convention), and the row is never regenerated. `GET /api/server` is public, has the same rate limit as the sign-in route, and answers `{ product: "amaterasu", instanceId, version }`, where `version` is the version the Server was built as. The secret is never exposed. Nothing sets the secret from an environment variable.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] The migration creates the identity row on a database that has none, and leaves an existing row alone when it runs again
- [ ] `GET /api/server` answers `{ product: "amaterasu", instanceId, version }` without a session
- [ ] `instanceId` is the same after a Server restart
- [ ] The route has the same rate limit as sign-in
- [ ] The Server can read the media-token secret internally, and no response or log line contains it
- [ ] `mise run check` is at 0 errors and 0 warnings
