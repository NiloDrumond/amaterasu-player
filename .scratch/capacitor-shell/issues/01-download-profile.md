# 01: Download profile as a device setting

**What to build:** New downloads use a download profile, `mp3-320` by default, chosen once per device on the Downloads page, in the browser as in the app to come. Source: `spec.md`, "Download profile", and "Server address" → "Stored value" for the settings store.

Introduce the **device settings store**: an interface with a local-storage implementation (the app's `@capacitor/preferences` one comes in ticket 06), shaped like the P6a `CredentialStore` in `apps/web/src/lib/services/session-credential.ts`. It outlives sign-out. The Server address (ticket 04) and Wi-Fi only (ticket 08) will live in it too, so give it room for more keys.

The download queue reads the current profile when a track starts downloading, puts it in the download URL, and records it on the download record, which already has a profile field. Existing records are not touched. Streaming stays `original`.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] `downloads.test.ts`: the profile in the download URL and on the record is the current setting
- [ ] `downloads.test.ts`: changing the setting does not touch existing records; a resumed group fetches its missing tracks with the new profile
- [ ] Settings store tests: default is `mp3-320`, a choice persists, sign-out does not clear it
- [ ] The Downloads page shows the profile picker (`MP3 320`, `Opus 128`, `Original`)
- [ ] Streaming URLs still use `original`
- [ ] `mise run check` is at 0 errors and 0 warnings, and the web tests pass
