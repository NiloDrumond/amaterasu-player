# 08: The `amaterasu-sync` command line

**What to build:** The binary: `login` (Server address, email, password; bearer session per ADR 0002, stored in the user's config directory keyed by Server identity, never on the Card), `init --model echo-nano [--profile mp3-320|original]`, `select add/remove/list` (collection or playlist by name, `favorites`, album or artist by name, resolved to ids through existing API endpoints; `list` shows each entry's track count and estimated size, and warns about entries the server reports missing), `sync [--dry-run] [--concurrency N] [--adopt]` with progress and a summary, and `status`. A real `ServerApi` over HTTP against the Card Listing endpoint (ticket 04) and the existing download endpoint. An expired or revoked session gives a clear error asking to sign in again. Exit non-zero when anything failed. Source: `spec.md`, "Modules", "Solution"; user stories 1–14, 36, 41, 42.

**Blocked by:** 04, 07

**Status:** resolved

- [x] Argument parsing and session storage are unit tested; the HTTP `ServerApi` deserialises the endpoint's actual DTOs
- [x] A run against a dev Server: login, init a temp dir as a Card, select a collection and a playlist, dry run, sync, re-sync copies zero bytes
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

- Commands in `apps/sync/src/app.rs`, parsing in `cli.rs` (clap derive; `--card DIR` is global, default `.`), sessions in `session.rs` (`sessions.json` in `~/.config/amaterasu-sync`, or `$AMATERASU_SYNC_CONFIG_DIR`; mode 0600; keyed by `instanceId`, one per Server, last sign-in is the default for `init`), HTTP `ServerApi` in `http.rs` (blocking reqwest, rustls). `login` checks `GET /api/server`, signs in with `client: "app"`, and stores the account id from `/api/auth/me`. `identity()` comes from the stored session.
- Names resolve through existing endpoints: `/collections` (matched client-side), `/playlists?q=`, `/albums/search?q=`, `/artists?q=`. An exact case-insensitive name wins, else a single partial match; anything else lists the choices for `--id`. `select remove` matches by the current name of what is selected, so renamed entries still work.
- `select list` and the over-budget refusal use each track's `entries` (pure, in `selection.rs`): tracks, size, and the size only that entry brings. The refusal fetches the listing a second time, because `SyncError::OverBudget` does not carry it.
- The HTTP client is tested against a stand-in server on localhost. The Card Listing body is `apps/sync/tests/fixtures/card-listing.json`, and a server test (`card_response.rs`) asserts that `CardListingResponse` serialises to exactly that file. Status mapping: 401 Unauthorized (the message says to sign in again), 404/410 NotFound, 408/429/5xx/network Transient, other 4xx Permanent.
- Dev Server run (throwaway Postgres, 6 generated FLACs): login, init, add a collection and a playlist, dry run, sync (5 tracks plus the M3U), and a re-sync that wrote 0 B. A rename on the Server showed up in `select list` and in remove by name. A deleted playlist was warned about, and its tracks and M3U were deleted. A revoked session gave the sign-in-again error and exit 1. Over-budget was not reproduced on a real disk; its message is unit tested.
- Review fix (story 3): on an interactive terminal (stdin and stderr), a `select` or `sync` that fails because the Server refused the session asks to sign in again as the same Account (`[Y/n]`, then the password), saves the new session and runs the command once more. A non-interactive run keeps the error and exit 1. The policy is `app::with_session`, tested in `tests/reauth.rs`. `HttpServer::session_expired()` records the refusal.
