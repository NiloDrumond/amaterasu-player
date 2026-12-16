# 10: Phone checklist

**What to build:** `docs/capacitor-shell-checklist.md`, in the style of the earlier checklists in `docs/`, covering every item listed under the spec's Testing Decisions ("The checklist covers"), with how to build and install the debug APK. Then a human walks it on a phone and records the results, including whether the media-session plugin alone was enough. Source: `spec.md`, "Testing Decisions".

**Blocked by:** 06, 07, 08, 09

**Status:** ready-for-human (rows left: Wi-Fi only, app update, storage persistence and orphan reconciliation)

- [x] The checklist exists and covers every listed item (`docs/capacitor-shell-checklist.md`)
- [ ] Walked on a phone, results recorded (human)

## Comments

**2026-12-15, first walk:** everything else passed. Found and fixed in that session: dev-build mixed content (4fcb4b9), the offline home page showing empty sections instead of the offline page, and the old-Server hint (removed). Client logs arrive but are sparse, because the logger only ships errors.
