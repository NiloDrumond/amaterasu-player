# 08: A failed download retries by itself

**What to build:** A download that gets no response, a 429 or a 5xx retries up to 3 times, after 2, 4 and 8 seconds. Any other status fails at once. A retrying track holds its slot, so it counts against the concurrency of 2. Source: `spec.md`, "Queue".

The delay is injected, as the queue's other dependencies are.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] No response, a 429 and a 500 retry
- [ ] A 404 does not retry
- [ ] The track ends `error` after the third retry, and can be started again
- [ ] A success on a retry ends `done`
- [ ] A retrying track holds its slot
- [ ] A failed retry leaves no record and no bytes
- [ ] `mise run check` is at 0 errors and 0 warnings
