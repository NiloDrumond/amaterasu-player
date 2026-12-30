# 07: Release CI checklist

**What to build:** `docs/release-ci-checklist.md`, in the style of the earlier checklists in `docs/`, covering every by-hand item under the spec's Testing Decisions. It starts with the prerequisites: merge `mobile` into `main`, run the key wizard for real, then tag `v0.2.0`. Then a human walks it and records the results. Walking it also closes P6b's ticket 08 (Wi-Fi only) and the "new screens straight away" app-update row of `docs/capacitor-shell-checklist.md`. Source: `../spec.md`, "Testing Decisions", "Prerequisite", user stories 35–36.

**Blocked by:** 01, 05, 06

**Status:** resolved

- [x] The checklist exists and covers every listed item, with the prerequisites first
- [x] Walked by a human, results recorded (human)
- [x] P6b's ticket 08 and its app-update row are updated once walked (human)

## Comments

**2026-12-18, walk:** walked by the maintainer, results in `docs/release-ci-checklist.md`. Accepted gaps, as the app has one user for now: "A second nightly upgrades the first" was skipped, and the upgrade over `v0.2.0` used a locally built signed APK rather than a `v0.2.1` release. P6b's ticket 08 is resolved and its "App update" row is ticked.
