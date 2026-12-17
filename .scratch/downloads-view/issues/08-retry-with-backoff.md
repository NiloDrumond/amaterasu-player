# 08: A failed download retries by itself

**What to build:** A download that gets no response, a 429 or a 5xx retries up to 3 times, after 2, 4 and 8 seconds. Any other status fails at once. A retrying track holds its slot, so it counts against the concurrency of 2. Source: `spec.md`, "Queue".

The delay is injected, as the queue's other dependencies are.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] No response, a 429 and a 500 retry
- [x] A 404 does not retry
- [x] The track ends `error` after the third retry, and can be started again
- [x] A success on a retry ends `done`
- [x] A retrying track holds its slot
- [x] A failed retry leaves no record and no bytes
- [x] `mise run check` is at 0 errors and 0 warnings

## Comments

Retry lives in `Downloads.#fetchTrack` (`apps/web/src/lib/state/downloads.svelte.ts`), inside the job, so a retrying track keeps its slot. `delay` joins `DownloadDeps`; `getDownloads()` passes a `setTimeout` wait. Only the track download retries: a failed blob write (a full disk would fail again) and cover fetches fail as before. A connection that drops mid-body is retried too, on the same 2/4/8s budget, since user story 25 asks that "one dropped connection" not leave holes; the partial bytes are discarded before the next try. A read failure is told apart from a write failure by watching the body stream the blob store reads. Tests: the `retry` block in `downloads.test.ts`, mutation-checked for the 404 and the held slot.
