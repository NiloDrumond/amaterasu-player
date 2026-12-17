# SPA Conversion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Convert the SvelteKit frontend from server-side rendering to a static single-page app that can be served from a directory and pointed at an arbitrary API origin.

**Architecture:** A new `lib/config.ts` holds a runtime API base (default `''`) that `api()` prefixes and `mediaUrl()` resolves against, so the 16 root-relative cover and stream URLs stop depending on the app and API sharing an origin. The 20 `+page.server.ts` loads and 3 `+layout.server.ts` guards become universal loads with unchanged bodies; login's form action becomes a client-side submit. Only once nothing server-side remains does the app flip to `ssr = false` with `adapter-static`, after which the production container drops the Bun process and nginx serves the bundle off disk.

**Tech Stack:** SvelteKit 2, Svelte 5 runes, TypeScript, vitest (`environment: 'node'`), bun (never npm/pnpm), Tailwind v4, nginx, Docker.

**Spec:** `docs/spa-conversion-design.md`

## Task Order

The order matters and is not the order the spec lists things in.

**Universal loads work under SSR** — they run on the server during the initial
render and on the client thereafter — so every load can be converted while the
app is still server-rendered, and the app keeps working the whole way.

**`ssr = false` does not.** The moment it is set, server loads stop running
during render and their data is instead fetched from `__data.json` endpoints
that a static build does not serve. Flipping render mode before the loads are
converted leaves every page without data. So the flip is Task 7, after the
last server load is gone, and `hooks.server.ts` survives until then because
its cookie forwarding still serves the universal loads' server-side fetches
during the transition.

Tasks 1–6 each leave a working, server-rendered app. Task 7 is the switch.

## Global Constraints

- **Package manager is `bun`.** Never `npm` or `pnpm`, in any task. Run frontend commands from `apps/web`.
- **Do not push.** Each task's final step commits that task's work only.
- **Checks must pass before each commit:** `bun run check` (0 errors, 0 warnings) and `bun run lint` from `apps/web`.
- **Prefer mise tasks** over invoking cargo/sqlx directly: `mise run check`, `mise run db:migrate`.
- **API base default is `''`** (empty string, meaning same origin). No environment variable is introduced anywhere in this plan.
- **No feature work.** P1 ships alone. If a task tempts you to improve adjacent behaviour, don't — note it and move on.
- **Load bodies are copied verbatim.** When converting a `+page.server.ts` to `+page.ts`, change only the filename and the `PageServerLoad`/`LayoutServerLoad` type name. Any other change is out of scope and defeats the reviewability this sub-project is structured around.

## Review Focus

Five conditions the spec implies that no happy path exercises, most likely to bite first:

1. **An already-absolute URL passed to `mediaUrl()`** must come back untouched. `mb-suggestion-list.svelte:74` renders external MusicBrainz Cover Art Archive URLs; prefixing one produces a broken image in the admin UI. *Pinned by Task 1.*
2. **A base with a trailing slash must not produce `//api/...`.** The base is user-supplied at runtime in P6, and `https://music.example.com/` is what a person actually types. *Pinned by Task 1.*
3. **A 429 from the rate limiter must not log the user out.** `(protected)/+layout.server.ts` deliberately distinguishes a genuine 401 from every other failure. The conversion preserves this by copying the body verbatim, so the risk is a well-meaning "cleanup" during the rename. *Pinned by Task 4 Step 3 and the Task 9 checklist.*
4. **`redirectTo` must still reject `//evil.example`.** The sanitization currently lives in the server action being deleted; if it isn't carried into the client handler, the login page becomes an open redirect. *Pinned by the tests in Task 4 and the flow check in Task 5.*
5. **A deep link to a nested route, loaded cold, must render that route** — not a 404 from nginx and not the home page. This is the entire purpose of the `index.html` fallback and the single most likely thing a misconfigured `try_files` breaks. *Pinned by Task 8 Step 5 and the Task 9 checklist.*

---

### Task 1: The runtime API base and `mediaUrl()`

The seam the packaged app needs. Pure module, fully unit-testable, nothing depends on it yet — so it lands first and the rest of the plan consumes a tested interface.

**Files:**
- Create: `apps/web/src/lib/config.ts`
- Test: `apps/web/src/lib/config.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `getApiBase(): string`
  - `setApiBase(base: string): void`
  - `mediaUrl(path: string): string`
  - `mediaUrl(path: string | null | undefined): string | undefined`

  Tasks 2 and 3 call these. The overload returning `undefined` for a nullish input exists because `<img src={undefined}>` makes no request while `<img src="">` re-requests the current page.

- [ ] **Step 1: Write the failing tests**

Create `apps/web/src/lib/config.test.ts`:

```typescript
import { beforeEach, describe, expect, it } from 'vitest';
import { getApiBase, mediaUrl, setApiBase } from './config';

describe('getApiBase', () => {
	beforeEach(() => setApiBase(''));

	it('defaults to the empty string, meaning same origin', () => {
		expect(getApiBase()).toBe('');
	});

	it('returns what was set', () => {
		setApiBase('https://music.example.com');
		expect(getApiBase()).toBe('https://music.example.com');
	});

	it('strips a trailing slash so joining never doubles up', () => {
		// A person typing their server address will include the slash.
		setApiBase('https://music.example.com/');
		expect(getApiBase()).toBe('https://music.example.com');
	});
});

describe('mediaUrl', () => {
	beforeEach(() => setApiBase(''));

	it('returns a root-relative path unchanged when the base is empty', () => {
		expect(mediaUrl('/api/covers/abc.jpg')).toBe('/api/covers/abc.jpg');
	});

	it('prefixes a root-relative path with the base', () => {
		setApiBase('https://music.example.com');
		expect(mediaUrl('/api/covers/abc.jpg')).toBe('https://music.example.com/api/covers/abc.jpg');
	});

	it('does not double the slash when the base had a trailing one', () => {
		setApiBase('https://music.example.com/');
		expect(mediaUrl('/api/covers/abc.jpg')).toBe('https://music.example.com/api/covers/abc.jpg');
	});

	it('passes an absolute http URL through untouched', () => {
		// The admin MusicBrainz suggestion list renders Cover Art Archive URLs,
		// which are already absolute and must not be prefixed.
		setApiBase('https://music.example.com');
		const external = 'https://coverartarchive.org/release/abc/front-250.jpg';
		expect(mediaUrl(external)).toBe(external);
	});

	it('passes a protocol-relative URL through untouched', () => {
		setApiBase('https://music.example.com');
		expect(mediaUrl('//coverartarchive.org/a.jpg')).toBe('//coverartarchive.org/a.jpg');
	});

	it('passes a data URL through untouched', () => {
		setApiBase('https://music.example.com');
		expect(mediaUrl('data:image/png;base64,iVBOR')).toBe('data:image/png;base64,iVBOR');
	});

	it('returns undefined for null or undefined so <img src> makes no request', () => {
		expect(mediaUrl(null)).toBeUndefined();
		expect(mediaUrl(undefined)).toBeUndefined();
	});
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd apps/web && bun run test src/lib/config.test.ts`
Expected: FAIL — `Failed to resolve import "./config"`. If it fails for any other reason, stop and read why.

- [ ] **Step 3: Write the implementation**

Create `apps/web/src/lib/config.ts`:

```typescript
/**
 * Which server the app talks to.
 *
 * Empty means same origin, which is always correct for the self-hosted web
 * deployment where nginx serves the bundle and proxies `/api` to the Rust
 * server. It is a runtime value rather than a build-time environment variable
 * because the only consumer of a non-empty base is the packaged Android app,
 * where the value is whatever address the user enters — unknown at build time.
 */
let apiBase = '';

export function getApiBase(): string {
	return apiBase;
}

export function setApiBase(base: string): void {
	// Normalise here rather than at every join site, so callers can
	// concatenate without thinking about it.
	apiBase = base.replace(/\/$/, '');
}

/** Already-resolved URLs: absolute, protocol-relative, or inline data. */
const ABSOLUTE = /^(?:[a-z][a-z\d+\-.]*:|\/\/)/i;

/**
 * Resolve a URL the API emitted (or that we built against it) into one the
 * browser can fetch.
 *
 * The Rust server emits origin-relative paths like `/api/covers/<path>`, which
 * is correct: the same instance legitimately answers on a LAN IP and on a
 * domain, so it cannot know its own public address. Resolving them is the
 * client's job, because only the client knows which origin it asked.
 */
export function mediaUrl(path: string): string;
export function mediaUrl(path: string | null | undefined): string | undefined;
export function mediaUrl(path: string | null | undefined): string | undefined {
	if (path === null || path === undefined) return undefined;
	if (ABSOLUTE.test(path)) return path;
	return `${apiBase}${path}`;
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd apps/web && bun run test src/lib/config.test.ts`
Expected: PASS, 10 tests.

- [ ] **Step 5: Run the full suite and checks**

Run: `cd apps/web && bun run test && bun run check && bun run lint`
Expected: all pass. 0 errors, 0 warnings.

- [ ] **Step 6: Commit**

```bash
git add apps/web/src/lib/config.ts apps/web/src/lib/config.test.ts
git commit -m "feat(web): add a runtime API base and media URL resolution"
```

---

### Task 2: Route API calls through the base

One chokepoint, already under test. Separate from Task 1 because a reviewer could reasonably accept the config module and reject how it's wired in.

**Files:**
- Modify: `apps/web/src/lib/services/api.ts`
- Test: `apps/web/src/lib/services/api.test.ts`

**Interfaces:**
- Consumes: `getApiBase()`, `setApiBase()` from Task 1.
- Produces: no signature change. `api()` keeps `(fetch, url, options?)`. Every service module keeps passing root-relative paths like `/api/auth/me`, unchanged.

- [ ] **Step 1: Write the failing tests**

In `apps/web/src/lib/services/api.test.ts`, add to the imports at the top:

```typescript
import { setApiBase } from '$lib/config';
```

Then append these two tests inside the existing `describe('api', ...)` block:

```typescript
	it('leaves the request URL alone when the base is empty', async () => {
		setApiBase('');
		const mockFetch = vi.fn().mockResolvedValue({
			ok: true,
			status: 200,
			json: () => Promise.resolve(null),
		}) as unknown as typeof fetch;

		await api(mockFetch, '/api/test');

		expect(mockFetch).toHaveBeenCalledWith('/api/test', {});
	});

	it('prefixes the configured base onto the request URL', async () => {
		setApiBase('https://music.example.com');
		const mockFetch = vi.fn().mockResolvedValue({
			ok: true,
			status: 200,
			json: () => Promise.resolve(null),
		}) as unknown as typeof fetch;

		await api(mockFetch, '/api/test');

		expect(mockFetch).toHaveBeenCalledWith('https://music.example.com/api/test', {});
		setApiBase('');
	});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd apps/web && bun run test src/lib/services/api.test.ts`
Expected: `prefixes the configured base` FAILS, reporting that `'/api/test'` was called instead of the prefixed URL. `leaves the request URL alone` passes already — that is correct and expected; it guards against a regression rather than driving new code.

- [ ] **Step 3: Write the implementation**

In `apps/web/src/lib/services/api.ts`, add the import:

```typescript
import { getApiBase } from '$lib/config';
```

Then find:

```typescript
		const res = await fetch(url, fetchOptions);
```

Replace with:

```typescript
		// Callers pass origin-relative paths; the base decides which server
		// that is. An empty base leaves the path exactly as it was.
		const res = await fetch(`${getApiBase()}${url}`, fetchOptions);
```

Leave the two `logger.error` calls reporting the original `url`, not the resolved one: the log is about which endpoint failed, and the base is noise that differs per install.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd apps/web && bun run test src/lib/services/api.test.ts`
Expected: PASS, 7 tests. The 5 pre-existing tests must still pass — they assert on `'/api/test'` with an empty base, which is the default.

- [ ] **Step 5: Run the full suite and checks**

Run: `cd apps/web && bun run test && bun run check && bun run lint`
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add apps/web/src/lib/services/api.ts apps/web/src/lib/services/api.test.ts
git commit -m "feat(web): resolve API requests against the configured base"
```

---

### Task 3: Resolve the 16 media URLs

The mechanical half of the media work. One task because the change is identical at every site and a reviewer gains nothing from seeing it in twelve pieces — but its own task because this is the one place a wrong edit breaks images silently rather than failing a type check.

**Files:**
- Modify: `apps/web/src/lib/player/player.svelte.ts:68` (`streamUrl`)
- Modify: `apps/web/src/lib/player/media-session.svelte.ts:93` (artwork)
- Modify these 12 files, at the `<img src>` binding on each line:
  - `apps/web/src/lib/components/player/player-bar.svelte:77`
  - `apps/web/src/lib/components/player/player-focused.svelte:79`
  - `apps/web/src/lib/components/player/queue-drawer.svelte:83`
  - `apps/web/src/lib/components/albums/album-cover-cell.svelte:20`
  - `apps/web/src/lib/components/albums/album-mobile-row.svelte:16`
  - `apps/web/src/lib/components/tracks/album-cell.svelte:14`
  - `apps/web/src/lib/components/tracks/track-mobile-row.svelte:25`
  - `apps/web/src/lib/components/home/home-card.svelte:29`
  - `apps/web/src/lib/components/admin/album-edit-form.svelte:137`
  - `apps/web/src/lib/components/admin/merge-dialog.svelte:297,318,363`
  - `apps/web/src/routes/(protected)/albums/[id]/+page.svelte:54`
  - `apps/web/src/routes/(protected)/admin/review/+page.svelte:222`

**Interfaces:**
- Consumes: `mediaUrl()` from Task 1.
- Produces: nothing new. Call sites only.

**Do NOT touch** `apps/web/src/lib/components/admin/mb-suggestion-list.svelte:74`. Its `src={thumb}` is an external MusicBrainz Cover Art Archive URL, already absolute. `mediaUrl()` would pass it through unchanged, so wrapping it is harmless but misleading — it implies the URL comes from our API when it does not.

- [ ] **Step 1: Resolve the stream URL**

In `apps/web/src/lib/player/player.svelte.ts`, add to the imports:

```typescript
import { mediaUrl } from '$lib/config';
```

Find:

```typescript
	streamUrl = $derived<string | null>(
		this.currentTrack ? `/api/tracks/${this.currentTrack.id}/stream` : null,
	);
```

Replace with:

```typescript
	streamUrl = $derived<string | null>(
		this.currentTrack ? mediaUrl(`/api/tracks/${this.currentTrack.id}/stream`) : null,
	);
```

- [ ] **Step 2: Resolve the Media Session artwork**

In `apps/web/src/lib/player/media-session.svelte.ts`, add the same import, then find line 93:

```typescript
		const cover = track.album?.coverUrl;
```

Replace with:

```typescript
		const cover = mediaUrl(track.album?.coverUrl);
```

- [ ] **Step 3: Resolve the 14 image bindings**

For each file and line listed under **Files**, wrap the bound expression in `mediaUrl(...)` and add `import { mediaUrl } from '$lib/config';` to that file's `<script>` block. Three patterns cover every site:

The plain case, worked on `album-cell.svelte:14`:

```svelte
<!-- before -->
<img class="size-8" src={album.coverUrl} alt={album.title} />
<!-- after -->
<img class="size-8" src={mediaUrl(album.coverUrl)} alt={album.title} />
```

Where a site already guards against a null cover, keep the guard exactly as it is and change only the `src` — `home-card.svelte:29`:

```svelte
{#if coverUrl}
	<img src={mediaUrl(coverUrl)} alt="" loading="lazy" class="size-full object-cover" />
{/if}
```

Where a site uses `?? undefined` to avoid an empty `src`, that becomes redundant — `mediaUrl` already returns `undefined` for a nullish input — so drop it. `album-cover-cell.svelte:20`:

```svelte
<!-- before -->
<img class="size-8" src={coverUrl ?? undefined} alt={title} />
<!-- after -->
<img class="size-8" src={mediaUrl(coverUrl)} alt={title} />
```

- [ ] **Step 4: Verify no cover binding was missed**

Run:

```bash
cd apps/web && grep -rn "src={" src --include="*.svelte" | grep -i "cover" | grep -v "mediaUrl"
```

Expected: no output. Any line printed is a site Step 3 missed.

Then confirm the external one was left alone:

```bash
cd apps/web && grep -n "src={thumb}" src/lib/components/admin/mb-suggestion-list.svelte
```

Expected: prints `src={thumb}` with no `mediaUrl` wrapper.

- [ ] **Step 5: Run the suite and checks**

Run: `cd apps/web && bun run test && bun run check && bun run lint`
Expected: all pass, 0 errors, 0 warnings. `check` is the real gate — a typo inside a wrapped expression is a type error, which is what makes this safe to do in bulk.

- [ ] **Step 6: Verify covers and playback still work**

Run the dev servers (`mise run dev:server` and `mise run dev:web`), then confirm album art renders on `/albums`, `/` and the player bar, and that a track plays. The base is empty, so every URL should be byte-identical to before — this step catches a wrapped expression that silently yields `undefined`.

- [ ] **Step 7: Commit**

```bash
git add apps/web/src
git commit -m "feat(web): resolve cover and stream URLs against the API base"
```

---

### Task 4: The three guards become universal layout loads

The riskiest task in the plan, and why it stands alone: these three files decide who sees what.

**Files:**
- Rename: `apps/web/src/routes/(protected)/+layout.server.ts` → `+layout.ts`
- Rename: `apps/web/src/routes/(auth)/+layout.server.ts` → `+layout.ts`
- Rename: `apps/web/src/routes/(protected)/admin/+layout.server.ts` → `+layout.ts`
- Create: `apps/web/src/lib/services/auth-redirect.ts`
- Test: `apps/web/src/lib/services/auth-redirect.test.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces: `safeRedirect(target: string | null): string`, used by Task 5. The layouts keep producing `data.user` and `data.recentPlaylists` for `(protected)/+layout.svelte`, and `data.user` plus `data.reviewCounts` for the admin layout — the same shapes as today, so no consumer changes.

- [ ] **Step 1: Rename the three files with git mv**

```bash
cd apps/web/src/routes
git mv "(protected)/+layout.server.ts" "(protected)/+layout.ts"
git mv "(auth)/+layout.server.ts" "(auth)/+layout.ts"
git mv "(protected)/admin/+layout.server.ts" "(protected)/admin/+layout.ts"
```

`git mv` rather than create-and-delete keeps the rename visible in the diff, which is what makes "the body is unchanged" reviewable.

- [ ] **Step 2: Change only the type names**

In each of the three files, change the type import and the annotation. Nothing else in any of them changes.

Find, in each file:

```typescript
import type { LayoutServerLoad } from './$types';
```

Replace with:

```typescript
import type { LayoutLoad } from './$types';
```

Then find:

```typescript
export const load: LayoutServerLoad = async (
```

Replace with:

```typescript
export const load: LayoutLoad = async (
```

- [ ] **Step 3: Verify the 401-versus-everything-else logic survived verbatim**

Run:

```bash
cd apps/web && sed -n '/status === 401/,/Failed to load user/p' "src/routes/(protected)/+layout.ts"
```

Expected: the output contains a `redirect(303, ...)` guarded by `status === 401`, then a *separate* `error(...)` branch for any other failure, with the comment explaining that a transient 429 or 5xx must not log the user out. If the `status === 401` guard has become a truthiness check on `errorMessage`, the behaviour has regressed — revert and redo Step 2.

- [ ] **Step 4: Write the redirect sanitization and its failing test**

The guards build `?redirectTo=${url.pathname}`; Task 5 moves the consumer to the client, so the sanitization needs its own tested home first. It currently lives inside the server action Task 5 deletes.

Create `apps/web/src/lib/services/auth-redirect.ts`, but with the body **deliberately incomplete** so the test can fail first:

```typescript
export function safeRedirect(target: string | null): string {
	return '/';
}
```

Create `apps/web/src/lib/services/auth-redirect.test.ts`:

```typescript
import { describe, expect, it } from 'vitest';
import { safeRedirect } from './auth-redirect';

describe('safeRedirect', () => {
	it('allows a same-site path', () => {
		expect(safeRedirect('/albums/123')).toBe('/albums/123');
	});

	it('falls back to the root when there is no target', () => {
		expect(safeRedirect(null)).toBe('/');
		expect(safeRedirect('')).toBe('/');
	});

	it('rejects an absolute URL', () => {
		expect(safeRedirect('https://evil.example/phish')).toBe('/');
	});

	it('rejects a protocol-relative URL', () => {
		// `//evil.example` starts with a slash but is another origin.
		expect(safeRedirect('//evil.example')).toBe('/');
	});
});
```

- [ ] **Step 5: Run the test to verify it fails for the right reason**

Run: `cd apps/web && bun run test src/lib/services/auth-redirect.test.ts`
Expected: FAIL, exactly one test — `allows a same-site path`, with `expected '/' to be '/albums/123'`. The three rejection tests pass against the stub, which is why the allow case is the one that has to fail: it is the only one that proves the function does anything.

- [ ] **Step 6: Write the real implementation**

Replace the body of `apps/web/src/lib/services/auth-redirect.ts`:

```typescript
/**
 * Where to send someone after they sign in.
 *
 * Only same-site paths are allowed. A value starting with `//` is a
 * protocol-relative URL that the browser treats as another origin, so it must
 * be rejected even though it starts with a slash. The value reaches us from
 * the auth guards' `?redirectTo=`, which anyone can put in a crafted link.
 */
export function safeRedirect(target: string | null): string {
	if (!target) return '/';
	if (!target.startsWith('/') || target.startsWith('//')) return '/';
	return target;
}
```

- [ ] **Step 7: Run the test to verify it passes**

Run: `cd apps/web && bun run test src/lib/services/auth-redirect.test.ts`
Expected: PASS, 4 tests.

- [ ] **Step 8: Run the suite and checks, then verify the guards by hand**

Run: `cd apps/web && bun run test && bun run check && bun run lint`
Expected: all pass.

Then with the dev servers running: signed out, visiting `/albums` redirects to `/login?redirectTo=/albums`; signed in, `/login` redirects to `/`; a non-admin visiting `/admin` gets 403.

- [ ] **Step 9: Commit**

```bash
git add apps/web/src
git commit -m "feat(web): move the three auth guards to universal loads"
```

---

### Task 5: Login becomes a client-side submit

**Files:**
- Delete: `apps/web/src/routes/(auth)/login/+page.server.ts`
- Modify: `apps/web/src/routes/(auth)/login/login-form.svelte`
- Modify: `apps/web/src/routes/(auth)/login/+page.svelte`

**Interfaces:**
- Consumes: `signIn(fetch, params)` from `$lib/services/auth-service` (existing, returns `Result<CurrentUserResponse>`), and `safeRedirect()` from Task 4.
- Produces: nothing. `LoginForm` loses its `form` prop and owns its own error state.

- [ ] **Step 1: Delete the form action**

```bash
cd apps/web && git rm "src/routes/(auth)/login/+page.server.ts"
```

- [ ] **Step 2: Rewrite the form to submit on the client**

Replace the contents of `apps/web/src/routes/(auth)/login/login-form.svelte`:

```svelte
<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { Button } from '$lib/components/ui/button/index';
	import * as Card from '$lib/components/ui/card/index';
	import { FieldGroup, Field, FieldLabel, FieldError } from '$lib/components/ui/field/index';
	import { Input } from '$lib/components/ui/input/index';
	import { signIn } from '$lib/services/auth-service';
	import { safeRedirect } from '$lib/services/auth-redirect';
	import { cn } from '$lib/utils';
	import type { HTMLAttributes } from 'svelte/elements';

	let { class: className, ...restProps }: HTMLAttributes<HTMLDivElement> = $props();

	const id = $props.id();
	let error = $state<string | null>(null);
	let submitting = $state(false);

	async function onsubmit(event: SubmitEvent) {
		// There is no server to post to: the form action this replaced could not
		// survive the static build.
		event.preventDefault();
		if (submitting) return;

		const data = new FormData(event.currentTarget as HTMLFormElement);
		const email = String(data.get('email') ?? '');
		const password = String(data.get('password') ?? '');

		submitting = true;
		error = null;
		const result = await signIn(fetch, { email, password });
		submitting = false;

		if (result.error) {
			error = result.error;
			return;
		}

		// `redirectTo` arrives from the auth guards and is attacker-controllable
		// via a crafted link, so it is sanitized before we navigate.
		await goto(safeRedirect(page.url.searchParams.get('redirectTo')), {
			// The session is established; forgetting the login page means Back
			// does not return to a form that would bounce straight out again.
			replaceState: true,
			invalidateAll: true,
		});
	}
</script>

<div class={cn('flex flex-col gap-6', className)} {...restProps}>
	<Card.Root>
		<Card.Header class="text-center">
			<Card.Title class="text-xl">Login</Card.Title>
		</Card.Header>
		<Card.Content>
			<form {onsubmit}>
				<FieldGroup>
					{#if error}
						<FieldError errors={[{ message: error }]} />
					{/if}
					<Field>
						<FieldLabel for="email-{id}">Email</FieldLabel>
						<Input id="email-{id}" name="email" type="email" placeholder="m@example.com" required />
					</Field>
					<Field>
						<div class="flex items-center">
							<FieldLabel for="password-{id}">Password</FieldLabel>
						</div>
						<Input id="password-{id}" name="password" type="password" required />
					</Field>
					<Field>
						<Button type="submit" disabled={submitting}>Login</Button>
					</Field>
				</FieldGroup>
			</form>
		</Card.Content>
	</Card.Root>
</div>
```

- [ ] **Step 3: Drop the `form` prop from the page**

In `apps/web/src/routes/(auth)/login/+page.svelte`, replace the `<script>` block:

```svelte
<script lang="ts">
	import LoginForm from './login-form.svelte';
</script>
```

and change the usage from `<LoginForm {form} />` to:

```svelte
		<LoginForm />
```

The rest of the file is unchanged.

- [ ] **Step 4: Run checks**

Run: `cd apps/web && bun run check && bun run lint`
Expected: 0 errors, 0 warnings. A leftover `form` reference or an unused `enhance` import surfaces here.

- [ ] **Step 5: Verify the flow by hand**

With the dev servers running:

1. Signed out, visit `/albums` → redirected to `/login?redirectTo=/albums`.
2. Submit a wrong password → the error renders in the form, the URL does not change, the button re-enables.
3. Submit the right password → lands on `/albums`, sidebar and player render.
4. Visit `/login?redirectTo=//evil.example` and sign in → lands on `/`, **not** on an external site.
5. Signed in, visit `/login` → redirected to `/`.
6. Sign out → back at `/login`.

- [ ] **Step 6: Commit**

```bash
git add apps/web/src
git commit -m "feat(web): submit login from the client instead of a form action"
```

---

### Task 6: The 20 page loads become universal loads

Bulk mechanical rename, safe in one task precisely because `bun run check` catches every mistake: a missed type name is a type error, not a runtime surprise.

**Files:** rename each of these from `+page.server.ts` to `+page.ts`, under `apps/web/src/routes/`:

- `(protected)/+page.server.ts`
- `(protected)/albums/+page.server.ts`
- `(protected)/albums/[id]/+page.server.ts`
- `(protected)/artists/+page.server.ts`
- `(protected)/artists/[id]/+page.server.ts`
- `(protected)/collections/+page.server.ts`
- `(protected)/collections/[id]/+page.server.ts`
- `(protected)/playlists/+page.server.ts`
- `(protected)/playlists/[id]/+page.server.ts`
- `(protected)/tags/+page.server.ts`
- `(protected)/tracks/+page.server.ts`
- `(protected)/admin/albums/+page.server.ts`
- `(protected)/admin/albums/[id]/+page.server.ts`
- `(protected)/admin/artists/+page.server.ts`
- `(protected)/admin/artists/[id]/+page.server.ts`
- `(protected)/admin/review/+page.server.ts`
- `(protected)/admin/tracks/+page.server.ts`
- `(protected)/admin/tracks/[id]/+page.server.ts`
- `(protected)/admin/tracks/deleted/+page.server.ts`
- `(protected)/admin/users/+page.server.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: the same `data` shapes every `+page.svelte` already consumes. No page component changes in this task.

- [ ] **Step 1: Rename all 20 files**

```bash
cd apps/web/src/routes
for f in $(find . -name "+page.server.ts"); do
  git mv "$f" "${f%/+page.server.ts}/+page.ts"
done
find . -name "+page.server.ts"
```

Expected: the final `find` prints nothing. Login's action was already deleted in Task 5, so every remaining `+page.server.ts` is a load.

- [ ] **Step 2: Switch the type names**

```bash
cd apps/web/src/routes
grep -rl "PageServerLoad" . | xargs sed -i 's/PageServerLoad/PageLoad/g'
grep -rn "PageServerLoad" .
```

Expected: the final `grep` prints nothing. This rewrites both the `import type { ... } from './$types'` line and the `export const load: ... =` annotation, which are the only two occurrences per file.

- [ ] **Step 3: Verify no load body changed**

Run:

```bash
cd apps/web && git add -A src/routes && git diff --cached -M --stat -- "src/routes/**/+page.ts"
```

Expected: every entry shows as a rename with at most 2 changed lines — the two from Step 2. Any file showing more has been edited beyond the rename; inspect it and revert the extra change.

- [ ] **Step 4: Run the suite and checks**

Run: `cd apps/web && bun run test && bun run check && bun run lint`
Expected: all pass, 0 errors, 0 warnings. A missed rename or a stale `$types` reference surfaces here.

- [ ] **Step 5: Verify every route still loads its data**

With the dev servers running, visit each of `/`, `/albums`, `/albums/<id>`, `/artists`, `/artists/<id>`, `/collections`, `/playlists`, `/playlists/<id>`, `/tags`, `/tracks`, `/admin/albums`, `/admin/review`, `/admin/tracks`, `/admin/users`. The app is still server-rendered at this point, so anything broken here is a conversion bug, not a render-mode one — which is exactly why this task comes before the flip.

- [ ] **Step 6: Commit**

```bash
git commit -m "feat(web): move the 20 page loads to universal loads"
```

---

### Task 7: Flip to a static SPA

Nothing server-side remains, so the render mode can change. This is the task that actually makes it an SPA.

**Files:**
- Create: `apps/web/src/routes/+layout.ts`
- Modify: `apps/web/svelte.config.js`
- Modify: `apps/web/package.json`, `apps/web/bun.lock`
- Modify: `apps/web/src/app.html`
- Delete: `apps/web/src/hooks.server.ts`

**Interfaces:**
- Consumes: the fully converted loads from Tasks 4–6.
- Produces: a static build at `apps/web/build/` containing `index.html`. Task 8 depends on that path and filename.

- [ ] **Step 1: Confirm nothing server-side is left**

```bash
cd apps/web && find src/routes -name "*.server.ts"; find src/routes -name "+server.ts"
```

Expected: both print nothing. If anything prints, stop — Tasks 4–6 are incomplete and flipping now would leave that route dataless.

- [ ] **Step 2: Confirm the client hook already covers error reporting**

Run: `cd apps/web && grep -n "handleError\|initClientLogging" src/hooks.client.ts`
Expected: both present. `hooks.client.ts` registers `handleError` reporting through `logger.captureError` and calls `initClientLogging()`. This is the check that makes deleting the server hook a removal rather than a regression — if this comes back empty, stop and raise it.

- [ ] **Step 3: Delete the server hook**

```bash
cd apps/web && git rm src/hooks.server.ts
```

Its `handleFetch` forwarded cookies and `X-Forwarded-*` onto server-side `/api` fetches, which only happen under SSR. Its `handleError` shipped SSR errors to `/api/client-logs`, which `hooks.client.ts` already does — and every error is now a browser error.

- [ ] **Step 4: Swap the adapter dependency**

```bash
cd apps/web
bun remove svelte-adapter-bun
bun add -d @sveltejs/adapter-static
```

- [ ] **Step 5: Point the config at the static adapter**

Replace the contents of `apps/web/svelte.config.js`:

```javascript
import adapter from '@sveltejs/adapter-static';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	kit: {
		// `fallback` makes every unmatched path serve the SPA shell, so a deep
		// link like /albums/<id> is routed by the client rather than 404ing.
		adapter: adapter({ fallback: 'index.html' }),
	},
};

export default config;
```

`csrf.trustedOrigins` is deliberately dropped: it configures SvelteKit's server-side CSRF check, which no longer runs.

- [ ] **Step 6: Disable SSR at the root**

Create `apps/web/src/routes/+layout.ts`:

```typescript
// The app is a static SPA: there is no server to render against, and nothing
// is prerenderable because every route's data comes from an authenticated API
// call made by the viewer.
export const ssr = false;
export const prerender = false;
```

- [ ] **Step 7: Add the cold-start shell**

With `ssr = false` the browser receives `index.html` and paints nothing until the root layout and the `(protected)` guard resolve `/api/auth/me`. Replace the `<body>` of `apps/web/src/app.html`:

```html
	<body data-sveltekit-preload-data="hover">
		<div style="display: contents">%sveltekit.body%</div>
		<!--
			Shown only until the app boots. With no SSR this is the first paint,
			and on a cold launch over a slow connection the auth guard's
			round-trip is long enough that a blank page reads as a broken app.
			Hydration removes it, so it deliberately does not mimic the real
			layout — matching it would flash a fake sidebar.
		-->
		<style>
			#boot {
				position: fixed;
				inset: 0;
				display: flex;
				align-items: center;
				justify-content: center;
				font:
					500 0.875rem/1 system-ui,
					sans-serif;
				color: #71717a;
				background: #fff;
			}
			@media (prefers-color-scheme: dark) {
				#boot {
					color: #a1a1aa;
					background: #09090b;
				}
			}
		</style>
		<div id="boot">Loading…</div>
	</body>
```

Then remove it once the app has mounted. In `apps/web/src/routes/+layout.svelte`, add inside the existing `<script>` block:

```typescript
	$effect(() => {
		// The boot placeholder in app.html covers the gap before hydration.
		document.getElementById('boot')?.remove();
	});
```

An effect in the root layout is used rather than a `sveltekit:start` listener because the effect is guaranteed to run once the layout mounts, with no dependency on an event name that varies between SvelteKit versions.

- [ ] **Step 8: Verify the build is static**

Run: `cd apps/web && bun run build`
Expected: succeeds. Then:

```bash
cd apps/web && ls build/index.html && ls build/index.js 2>&1
```

Expected: `build/index.html` exists; `build/index.js` does **not** (no server entry). The `Using svelte-adapter-bun ✔ done` line is gone.

- [ ] **Step 9: Verify the SPA works in preview**

Run: `cd apps/web && bun run preview`

With the Rust server running, in a browser:

1. The `Loading…` placeholder appears briefly and is gone once the app renders. Inspect the DOM and confirm no `#boot` element remains.
2. Sign in, navigate several routes, play a track.
3. Reload directly on a nested URL such as `/albums/<id>` — it renders that route.

If `Loading…` persists after the app renders, the Step 7 effect is not running; fix that before continuing rather than removing the placeholder.

- [ ] **Step 10: Run the suite and checks**

Run: `cd apps/web && bun run test && bun run check && bun run lint`
Expected: all pass, 0 errors, 0 warnings.

- [ ] **Step 11: Commit**

```bash
git add apps/web
git commit -m "feat(web): render client-side and build to static files"
```

---

### Task 8: Serve the static bundle from the container

The deployment half. The conversion is inert in production until nginx serves it, which is why this is in the same sub-project rather than deferred.

**Files:**
- Modify: `Dockerfile`
- Modify: `infra/docker/nginx.conf`
- Modify: `infra/docker/entrypoint.sh`

**Interfaces:**
- Consumes: the static build at `apps/web/build/` from Task 7, copied to `/app/web` in the image.
- Produces: a container running two processes, serving the SPA on port 3000 with `/api`, `/health` and `/admin/logs` proxied to the Rust server.

- [ ] **Step 1: Drop Bun from the runtime image**

In `Dockerfile`, delete these two lines:

```dockerfile
COPY --from=web-builder /usr/local/bin/bun /usr/local/bin/bun
RUN ln -s /usr/local/bin/bun /usr/local/bin/bunx
```

and delete this line from the `ENV` block:

```dockerfile
ENV ORIGIN=http://127.0.0.1:3000
```

`ORIGIN` existed only to tell the Bun SvelteKit server its public origin. Leave `COPY --from=web-builder /app/build /app/web` exactly as it is — the contents are now static files rather than a server bundle.

- [ ] **Step 2: Serve the bundle from nginx**

In `infra/docker/nginx.conf`:

Delete the `upstream web` block:

```nginx
    upstream web {
        server 127.0.0.1:3001;
    }
```

Delete the websocket upgrade map, which existed for the SSR proxy:

```nginx
    map $http_upgrade $connection_upgrade {
        default upgrade;
        ''      close;
    }
```

Delete the SSR-motivated proxy header buffer bump and its comment:

```nginx
    # SvelteKit SSR can emit large response headers (e.g. several Set-Cookie on
    # authenticated requests). The default 4k/8k proxy header buffer overflows
    # and nginx returns 502 ("upstream sent too big header"), so bump it.
    proxy_buffer_size 16k;
    proxy_buffers 8 16k;
    proxy_busy_buffers_size 32k;
```

Replace the whole `location /` block with a static root:

```nginx
        location / {
            root /app/web;
            # Every unmatched path falls through to the SPA shell so the client
            # router can handle deep links like /albums/<id>. Without this, a
            # cold load of any nested route 404s.
            try_files $uri $uri/ /index.html;
        }
```

Leave `location /api/`, `location /health` and `location /admin/logs` exactly as they are, including their `X-Forwarded-*` headers — the Rust server still needs them for `request_is_secure` and the per-IP rate limiter.

- [ ] **Step 3: Drop the Bun process from the entrypoint**

Replace the contents of `infra/docker/entrypoint.sh`:

```bash
#!/bin/bash
set -e

cleanup() {
    echo "Shutting down..."
    kill "$SERVER_PID" "$NGINX_PID" 2>/dev/null || true
    wait "$SERVER_PID" "$NGINX_PID" 2>/dev/null || true
    exit 0
}

trap cleanup TERM INT

# Start the Rust API server
amaterasu-server &
SERVER_PID=$!

# Start nginx in foreground mode (but backgrounded so we can wait)
nginx -g 'daemon off;' &
NGINX_PID=$!

# Wait for either process to exit — if one dies, bring down the container
wait -n "$SERVER_PID" "$NGINX_PID" 2>/dev/null
EXIT_CODE=$?

echo "Process exited with code $EXIT_CODE, shutting down..."
cleanup
exit $EXIT_CODE
```

The static bundle needs no process of its own; nginx reads it off disk.

- [ ] **Step 4: Build the image**

Run: `docker compose -f docker-compose.build.yml build`
Expected: succeeds. If the web-builder stage fails on the adapter, `bun.lock` from Task 7 was not committed.

- [ ] **Step 5: Run it and verify the deployment**

Start the container, then check each of these.

Two processes, not three:

```bash
docker compose exec <service> ps -A -o comm= | sort -u
```
Expected: `amaterasu-server` and `nginx` present, **no `bun`**.

The healthcheck path still reaches the API through nginx:

```bash
curl -sf http://localhost:3000/health
```
Expected: succeeds.

A deep link returns the SPA shell rather than 404:

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3000/albums/does-not-matter
```
Expected: `200`. A `404` means `try_files` is wrong — Review Focus item 5, and the most likely thing to break here.

The API is still proxied and not shadowed by the static root:

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3000/api/auth/me
```
Expected: `401` (unauthenticated), **not** `404`. A 404 means `location /` is shadowing `/api/`.

Then in a browser: sign in, navigate a few routes, play a track, and reload directly on a nested URL.

- [ ] **Step 6: Commit**

```bash
git add Dockerfile infra/docker/nginx.conf infra/docker/entrypoint.sh
git commit -m "feat(docker): serve the static bundle from nginx, drop the bun process"
```

---

### Task 9: The verification checklist and doc corrections

**Files:**
- Create: `docs/spa-conversion-checklist.md`
- Modify: `docs/android-app-design.md` (the P1 section)

**Interfaces:**
- Consumes: nothing.
- Produces: the checklist that is P1's acceptance test.

- [ ] **Step 1: Write the checklist**

Create `docs/spa-conversion-checklist.md`:

```markdown
# SPA Conversion Verification Checklist

P1's acceptance test. Walk every row before merging. A *cold load* means
pasting the URL into a fresh tab, not navigating to it — that is what
exercises the `index.html` fallback.

## Routes

| Route | Data | Renders | Pagination/sort | Covers | Cold load |
|---|---|---|---|---|---|
| `/` | | | n/a | | |
| `/login` | n/a | | n/a | n/a | |
| `/albums` | | | | | |
| `/albums/<id>` | | | n/a | | |
| `/artists` | | | | n/a | |
| `/artists/<id>` | | | n/a | | |
| `/collections` | | | | n/a | |
| `/collections/<id>` | | | n/a | | |
| `/playlists` | | | | | |
| `/playlists/<id>` | | | n/a | | |
| `/tags` | | | | n/a | |
| `/tracks` | | | | | |
| `/tracks?f=favorites` | | | | | |
| `/search` | | | n/a | | |
| `/admin` | | | n/a | n/a | |
| `/admin/albums` | | | | | |
| `/admin/albums/<id>` | | | n/a | | |
| `/admin/artists` | | | | n/a | |
| `/admin/artists/<id>` | | | n/a | | |
| `/admin/review` | | | n/a | | |
| `/admin/tracks` | | | | | |
| `/admin/tracks/<id>` | | | n/a | | |
| `/admin/tracks/deleted` | | | | n/a | |
| `/admin/users` | | | | n/a | |

`/search` and `/admin` had no server load before the conversion, so they
should be entirely unaffected. They are listed to prove it.

## Flows

- [ ] Signed out, visiting `/albums` redirects to `/login?redirectTo=/albums`.
- [ ] Login with a wrong password shows the error without navigating.
- [ ] Login with the right password lands on `redirectTo`.
- [ ] `/login?redirectTo=//evil.example` then signing in lands on `/`.
- [ ] Visiting `/login` while signed in redirects to `/`.
- [ ] A non-admin visiting `/admin` gets 403.
- [ ] Logout returns to `/login`.
- [ ] **A 429 does not log you out.** Trip the rate limiter by reloading hard
      and repeatedly; confirm the app shows an error rather than bouncing to
      `/login`. This is the regression that stays invisible until it happens
      to a real user.
- [ ] Playback: a track streams, and the visualizer animates. The visualizer
      is the tell that the analyser graph survived the `streamUrl` change,
      since `attachAudio()` routes all output through it.
- [ ] The Media Session notification shows artwork. Chrome gates
      `navigator.mediaSession` on a secure context, so test over HTTPS or add
      the origin to `chrome://flags/#unsafely-treat-insecure-origin-as-secure`.
- [ ] Browser Back and Forward across several routes behave as before.
- [ ] A hard reload mid-session restores the same route.
- [ ] The boot placeholder appears and then disappears; no `#boot` element
      remains in the DOM.

## Container

- [ ] Two processes, no `bun`.
- [ ] `/health` returns success.
- [ ] A deep link returns 200 and renders the route.
- [ ] `/api/auth/me` returns 401, not 404.
```

- [ ] **Step 2: Correct the P1 section of the parent design doc**

`docs/android-app-design.md`'s P1 section contradicts the spec in three places. Fix each.

Find the bullet reading:

> - Each of the 21 `+page.server.ts` files becomes `+page.ts`. Pagination and
>   sort already travel through `url.searchParams`
>   (`apps/web/src/lib/utils/pagination.ts`), which behaves identically in a
>   universal load.

Replace with:

```markdown
- Twenty of the 21 `+page.server.ts` files become `+page.ts`. Pagination and
  sort already travel through `url.searchParams`
  (`apps/web/src/lib/utils/pagination.ts`), which behaves identically in a
  universal load. The 21st, `(auth)/login/+page.server.ts`, is a form action
  rather than a load: form actions need a server, so it becomes a client-side
  submit instead of a rename.
```

Find the bullet reading:

> - The API base URL becomes configurable rather than implicitly same-origin, so
>   the packaged app can point at an arbitrary server.

Replace with:

```markdown
- The API base URL becomes configurable rather than implicitly same-origin, so
  the packaged app can point at an arbitrary server. It is a **runtime** value,
  not a build-time environment variable: the web deployment is always
  same-origin, and the packaged app's value is whatever address the user
  enters, which is unknown at build time.
- The server keeps emitting origin-relative media URLs — it is reachable at
  more than one address, so it cannot know its own. The client resolves them
  through `mediaUrl()` at 16 sites: 14 `<img src>` bindings, the Media Session
  artwork, and the player's `streamUrl`.
```

Then add, at the end of the P1 section:

```markdown
Specified in `docs/spa-conversion-design.md`, planned in
`docs/spa-conversion-plan.md`, verified against
`docs/spa-conversion-checklist.md`.
```

- [ ] **Step 3: Walk the checklist**

Fill in every cell and tick every flow. Any failure is a bug in an earlier task — fix it there, in its own commit, rather than patching around it here.

- [ ] **Step 4: Final verification**

Run from the repo root: `mise run check`
Expected: cargo check, clippy, and the frontend type and lint checks all pass.

Run: `cd apps/web && bun run test`
Expected: all pass. The suite should now be 10 test files — the 8 that exist today plus `config.test.ts` and `auth-redirect.test.ts`.

- [ ] **Step 5: Commit**

```bash
git add docs/spa-conversion-checklist.md docs/android-app-design.md
git commit -m "docs: add the P1 verification checklist and correct the parent design"
```
