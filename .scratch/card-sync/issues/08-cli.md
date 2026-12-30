# 08: The `amaterasu-sync` command line

**What to build:** The binary: `login` (Server address, email, password; bearer session per ADR 0002, stored in the user's config directory keyed by Server identity, never on the Card), `init --model echo-nano [--profile mp3-320|original]`, `select add/remove/list` (collection or playlist by name, `favorites`, album or artist by name, resolved to ids through existing API endpoints; `list` shows each entry's track count and estimated size, and warns about entries the server reports missing), `sync [--dry-run] [--concurrency N] [--adopt]` with progress and a summary, and `status`. A real `ServerApi` over HTTP against the Card Listing endpoint (ticket 04) and the existing download endpoint. An expired or revoked session gives a clear error asking to sign in again. Exit non-zero when anything failed. Source: `spec.md`, "Modules", "Solution"; user stories 1–14, 36, 41, 42.

**Blocked by:** 04, 07

**Status:** ready-for-agent

- [ ] Argument parsing and session storage are unit tested; the HTTP `ServerApi` deserialises the endpoint's actual DTOs
- [ ] A run against a dev Server: login, init a temp dir as a Card, select a collection and a playlist, dry run, sync, re-sync copies zero bytes
- [ ] `mise run check` is at 0 errors and 0 warnings

## Comments
