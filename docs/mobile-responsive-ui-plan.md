# Mobile Responsive UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Amaterasu usable one-handed on a phone — starting with
navigation, which is currently unreachable there — without changing the desktop
experience.

**Architecture:** CSS breakpoints handle everything structural (spacing, type,
visibility, touch targets). JavaScript (`IsMobile`, 768px) is used for exactly
one thing: swapping the shared data-table's rows for two-line list items, where
the markup genuinely differs. The sidebar's off-canvas sheet and the
full-screen player already exist and are adapted rather than rebuilt.

**Tech Stack:** Svelte 5 (runes), SvelteKit, Tailwind v4, shadcn-svelte,
TanStack table-core, bun.

**Spec:** `docs/mobile-responsive-ui-design.md`

## Global Constraints

- **Desktop must not change.** Every mobile rule is `md:`-prefixed or gated on
  `IsMobile`. A reviewer should be able to load any screen at 1440px and see no
  difference.
- **Single breakpoint: 768px**, matching `IsMobile` in
  `apps/web/src/lib/hooks/is-mobile.svelte.ts`. Do not introduce a second tier.
- **Density is preserved.** No new whitespace, hero sections, greetings, or
  navigation affordances duplicating the sidebar.
- **Touch targets are 44px below `md` only** — `size-11 md:size-9` — so desktop
  density is untouched.
- **Admin screens are out of scope.** They keep their tables; they simply get no
  `mobileRow` snippet.
- Use bun, never npm/pnpm: `bun run check`, `bun run lint`, `bun format`.
- Commands run from `apps/web`.
- Do not commit unless explicitly asked; leave changes in the working tree.

### Testing reality — read this before Task 1

**There is no component-test infrastructure in this repo.** The vitest config
lives in `apps/web/vite.config.ts` and sets `environment: 'node'` with no jsdom;
existing tests cover pure logic only. Nothing in this plan is pure logic worth
unit-testing — it is layout.

So tasks here do **not** follow a red/green test cycle, and you should not
invent one. Writing tests that assert Tailwind classes exist would prove
nothing and break on every refactor. Each task instead ends with:

1. `bun run check` — svelte-check, must report 0 errors and 0 warnings
2. `bun run lint` — prettier and eslint clean
3. **Explicit visual verification** at stated viewport widths, with stated
   things to look for

Verification steps name exact widths and exact expected observations. Treat
them as the test: if you cannot confirm the stated observation, the task is not
done. Browser devtools responsive mode at 390×844 (iPhone 12/13/14 class) and
1440×900 is sufficient for everything except safe-area insets, which only
resolve on a real device.

## Review Focus

Failure modes the spec implies but no automated test will catch. Each has a
verification step in the task that owns the code.

1. **Tracks with no album, no cover, or no artist.** `TrackResponse.album` and
   `.artist` are both nullable and `album.coverUrl` is `string | null`. A mobile
   row or mini-player that assumes they exist will render broken images or throw.
   (Tasks 3, 5.)
2. **Very long titles and artist names at 390px.** The two-line row must
   truncate rather than wrap to four lines or push the trailing `⋮` off-screen.
   (Tasks 3, 4.)
3. **Empty lists.** The table renders a "No results." row; the mobile list must
   render an equivalent, not silently nothing. (Task 2.)
4. **Crossing the breakpoint mid-session** — rotating, or resizing on desktop.
   `IsMobile` is reactive, so the table/list swap happens live; it must not
   throw, lose scroll position catastrophically, or leave a context menu open
   and orphaned. (Task 2.)
5. **Row selection has no mobile equivalent.** `tracks/columns.ts` defines a
   `select` checkbox column used for bulk actions. Mobile rows render no
   checkbox, so any flow that depends on selection is unreachable on a phone.
   This is a **gap the spec did not address**; the ruling below resolves it.
   (Task 3.)

**Ruling on selection (spec gap found during planning):** multi-select stays
desktop-only, on the same reasoning that excludes admin screens — bulk tagging
and bulk edits are not phone work. Mobile rows render no checkbox, and no
selection-dependent affordance is shown below `md`. If a future need appears,
long-press-to-select is the natural addition, and it is deliberately not built
now.

---

## File Structure

**Created**

| File | Responsibility |
|---|---|
| `src/lib/components/mobile-top-bar.svelte` | Sticky top bar below `md`: sidebar trigger + section label |
| `src/lib/components/tracks/track-mobile-row.svelte` | Two-line list item for a track |
| `src/lib/components/albums/album-mobile-row.svelte` | Two-line list item for an album |
| `src/lib/components/artists/artist-mobile-row.svelte` | Two-line list item for an artist |
| `src/lib/components/playlists/playlist-mobile-row.svelte` | Two-line list item for a playlist |

**Modified**

| File | Change |
|---|---|
| `src/app.html` | `viewport-fit=cover` |
| `src/routes/(protected)/+layout.svelte` | Render top bar; widen inset bottom padding |
| `src/lib/components/ui/data-table/data-table.svelte` | `mobileRow` snippet prop + list branch |
| `src/lib/components/player/player-bar.svelte` | Mobile mini-player branch |
| `src/lib/components/player/player-focused.svelte` | Mobile padding, type, safe areas |
| 8 list screens | Pass the matching `mobileRow` snippet |

---

## Task 1: Viewport meta and the mobile top bar

This is the task that fixes the actual bug: the sidebar already collapses to a
sheet below 768px, but nothing renders a trigger, so navigation is unreachable
on a phone.

**Files:**
- Modify: `apps/web/src/app.html`
- Create: `apps/web/src/lib/components/mobile-top-bar.svelte`
- Modify: `apps/web/src/routes/(protected)/+layout.svelte`

**Interfaces:**
- Consumes: `Sidebar.Trigger` from `$lib/components/ui/sidebar`, which calls
  `useSidebar().toggle()` internally — no props needed.
- Produces: `MobileTopBar` (no props). Later tasks do not depend on it.

- [ ] **Step 1: Add `viewport-fit=cover`**

Without this, `env(safe-area-inset-*)` always resolves to `0px` and Tasks 5 and
6 cannot position anything clear of the gesture bar.

In `apps/web/src/app.html`, replace the viewport meta line:

```html
		<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
```

- [ ] **Step 2: Create the top bar**

Create `apps/web/src/lib/components/mobile-top-bar.svelte`:

```svelte
<script lang="ts">
	import * as Sidebar from '$lib/components/ui/sidebar';

	type Props = {
		/** Section name shown beside the trigger, e.g. "Tracks". */
		title?: string;
	};

	let { title }: Props = $props();
</script>

<!--
	Hidden from `md` up: desktop has the persistent sidebar and needs no trigger.
	`pt-[env(safe-area-inset-top)]` keeps the row clear of the status bar /
	notch once the app runs full-bleed in the Capacitor shell.
-->
<header
	class="sticky top-0 z-40 flex h-14 items-center gap-2 border-b bg-background px-2 pt-[env(safe-area-inset-top)] md:hidden"
>
	<Sidebar.Trigger class="size-11" />
	{#if title}
		<span class="truncate font-medium">{title}</span>
	{/if}
</header>
```

- [ ] **Step 3: Render it in the protected layout**

In `apps/web/src/routes/(protected)/+layout.svelte`, add the import beside the
existing component imports:

```ts
	import MobileTopBar from '$lib/components/mobile-top-bar.svelte';
```

Then place it inside `Sidebar.Inset`, immediately before `{@render children()}`:

```svelte
	<Sidebar.Inset class={player.currentTrack ? 'pb-20' : undefined}>
		<MobileTopBar />
		{@render children()}
	</Sidebar.Inset>
```

Leave the `pb-20` alone for now — Task 5 revisits it once the mini-player's
height is settled.

- [ ] **Step 4: Verify**

Run from `apps/web`:

```bash
bun run check && bun run lint
```

Expected: `0 ERRORS 0 WARNINGS`, and prettier/eslint clean.

- [ ] **Step 5: Verify visually**

Start the dev server (`mise run dev:web` from the repo root) and open the app in
responsive mode.

At **390×844**:
- A 56px-tall bar is pinned to the top of the content area with a hamburger icon.
- Tapping it slides the sidebar in as a sheet from the left.
- Every nav destination in the sheet is reachable and navigates correctly.
- Tapping outside the sheet closes it.

At **1440×900**:
- **No top bar is visible at all.** The persistent sidebar is unchanged.

If the bar appears on desktop, the `md:hidden` is missing or the breakpoint is
wrong. If the sheet does not open, `Sidebar.Trigger` is not inside
`Sidebar.Provider` — check that `MobileTopBar` is rendered inside
`Sidebar.Inset` and not outside the provider.

---

## Task 2: `mobileRow` support in the shared data-table

One component renders all 14 list screens. This task adds the mobile branch but
wires no screens to it, so nothing changes yet — screens opt in during Tasks 3
and 4, and any screen that never opts in (all six admin screens) keeps its
table.

**Files:**
- Modify: `apps/web/src/lib/components/ui/data-table/data-table.svelte`

**Interfaces:**
- Consumes: `IsMobile` from `$lib/hooks/is-mobile.svelte.js`; the existing
  `rowContextMenu?: Snippet<[{ row: TData; trigger: RowTrigger }]>` prop and its
  `RowTrigger = Snippet<[{ props: Record<string, unknown> }]>` type, both already
  declared in this file.
- Produces: a new optional prop
  `mobileRow?: Snippet<[{ row: TData; index: number }]>`. Tasks 3 and 4 supply
  it. When absent, rendering is byte-identical to today.

- [ ] **Step 1: Import `IsMobile` and declare the prop**

In the `<script>` block, add to the imports:

```ts
	import { IsMobile } from '$lib/hooks/is-mobile.svelte.js';
```

Add to the `DataTableProps` type, after `groupHeader`:

```ts
		/**
		 * Rendered instead of a table row below the mobile breakpoint. Screens
		 * that omit it keep the table at every width — which is how the admin
		 * screens opt out.
		 */
		mobileRow?: Snippet<[{ row: TData; index: number }]>;
```

Add `mobileRow` to the `$props()` destructuring, after `groupHeader`.

Then, below the destructuring:

```ts
	const isMobile = new IsMobile();
	// Only switch when a screen actually supplied a mobile rendering.
	const useMobileList = $derived(isMobile.current && !!mobileRow);
```

- [ ] **Step 2: Wrap the existing table and add the list branch**

The template currently opens with:

```svelte
<div class="rounded-md border">
	<Table.Root class="table-fixed">
```

Change the outer wrapper so the table only renders on the desktop path, and add
the mobile list alongside it. Replace that opening with:

```svelte
{#if useMobileList}
	<ul class="divide-y rounded-md border">
		{#each rows as row, i (row.id)}
			{#snippet mobileTrigger({ props: triggerProps }: { props: Record<string, unknown> })}
				<li
					{...triggerProps}
					data-state={isRowPlaying?.(row.original)
						? 'playing'
						: undefined}
					class={onRowClick ? 'cursor-pointer' : undefined}
					onclick={onRowClick
						? (e: MouseEvent) => handleRowClick(e, row.original, row.index)
						: undefined}
				>
					{@render mobileRow!({ row: row.original, index: row.index })}
				</li>
			{/snippet}
			{#if rowContextMenu}
				{@render rowContextMenu({ row: row.original, trigger: mobileTrigger })}
			{:else}
				{@render mobileTrigger({ props: {} })}
			{/if}
		{:else}
			<li class="p-6 text-center text-sm text-muted-foreground">No results.</li>
		{/each}
	</ul>
{:else}
<div class="rounded-md border">
	<Table.Root class="table-fixed">
```

and close the `{#if}` immediately after the existing `</div>` that closes
`rounded-md border`, before the pagination controls:

```svelte
</div>
{/if}
```

Two things this deliberately preserves:

- **Context menus still work.** The mobile branch reuses the same
  `rowContextMenu` snippet with a different trigger, so each domain's existing
  context menu component is unchanged.
- **The empty state exists.** The `{:else}` on the `{#each}` renders "No
  results." exactly as the table does. Without it an empty list would render an
  empty bordered box.

Pagination, sorting controls and the column toggle stay outside the branch and
render at both widths, unchanged.

- [ ] **Step 3: Verify nothing changed**

```bash
bun run check && bun run lint
```

Expected: `0 ERRORS 0 WARNINGS`; prettier/eslint clean.

- [ ] **Step 4: Verify no screen changed yet**

Open `/tracks` at **390×844** and **1440×900**.

Expected at both widths: the normal table, exactly as before. No screen has
supplied `mobileRow` yet, so `useMobileList` is always false. If the tracks page
looks different at either width, the branch is wrong.

---

## Task 3: Track mobile row

Tracks are the app's most-used list and appear on four screens.

**Files:**
- Create: `apps/web/src/lib/components/tracks/track-mobile-row.svelte`
- Modify: `apps/web/src/routes/(protected)/tracks/+page.svelte`
- Modify: `apps/web/src/routes/(protected)/albums/[id]/+page.svelte`
- Modify: `apps/web/src/routes/(protected)/playlists/[id]/+page.svelte`
- Modify: `apps/web/src/routes/(protected)/collections/[id]/+page.svelte`

**Interfaces:**
- Consumes: `mobileRow?: Snippet<[{ row: TData; index: number }]>` from Task 2;
  `TrackResponse` from `$lib/bindings/response/track/track-response`;
  the existing `TrackActions` component from
  `$lib/components/tracks/track-actions.svelte`.
- Produces: `TrackMobileRow` with props `{ track: TrackResponse }`.

- [ ] **Step 1: Create the row component**

Create `apps/web/src/lib/components/tracks/track-mobile-row.svelte`:

```svelte
<script lang="ts">
	import type { TrackResponse } from '$lib/bindings/response/track/track-response';
	import { formatMilliseconds } from '$lib/utils/date';
	import TrackActions from './track-actions.svelte';

	type Props = { track: TrackResponse };
	let { track }: Props = $props();

	// `artist` and `album` are both nullable on TrackResponse, and `coverUrl` is
	// nullable on the album — a track can legitimately have none of them.
	const secondary = $derived(
		[track.artist?.name, track.album?.title].filter(Boolean).join(' · '),
	);
</script>

<div class="flex items-center gap-3 px-3 py-2">
	{#if track.album?.coverUrl}
		<img src={track.album.coverUrl} alt="" class="size-10 shrink-0 rounded object-cover" />
	{:else}
		<div class="size-10 shrink-0 rounded bg-muted"></div>
	{/if}

	<!--
		min-w-0 is load-bearing: without it the flex item refuses to shrink below
		its content width and long titles push the actions button off-screen
		instead of truncating.
	-->
	<div class="flex min-w-0 flex-1 flex-col">
		<span
			class="truncate text-sm group-data-[state=playing]/row:font-medium group-data-[state=playing]/row:text-primary"
		>
			{track.title}
		</span>
		{#if secondary}
			<span class="truncate text-xs text-muted-foreground">{secondary}</span>
		{/if}
	</div>

	<span class="shrink-0 text-xs text-muted-foreground tabular-nums">
		{formatMilliseconds(track.durationMs)}
	</span>

	<div class="shrink-0" data-no-focus>
		<TrackActions {track} />
	</div>
</div>
```

- [ ] **Step 2: Wire it into the tracks screen**

In `apps/web/src/routes/(protected)/tracks/+page.svelte`, add the import:

```ts
	import TrackMobileRow from '$lib/components/tracks/track-mobile-row.svelte';
```

Find the `<DataTable ... />` usage and add the snippet as a child, keeping every
existing prop:

```svelte
	{#snippet trackMobileRow({ row }: { row: TrackResponse })}
		<TrackMobileRow track={row} />
	{/snippet}
```

and pass it: `mobileRow={trackMobileRow}`.

- [ ] **Step 3: Wire the same row into the three detail screens**

Repeat Step 2 exactly — the same import, the same snippet, the same
`mobileRow={trackMobileRow}` prop — in each of:

- `apps/web/src/routes/(protected)/albums/[id]/+page.svelte`
- `apps/web/src/routes/(protected)/playlists/[id]/+page.svelte`
- `apps/web/src/routes/(protected)/collections/[id]/+page.svelte`

Each of these renders a track list through the same `DataTable`. If any of them
passes a different row type, stop and report it rather than adapting the
component.

- [ ] **Step 4: Verify**

```bash
bun run check && bun run lint
```

Expected: `0 ERRORS 0 WARNINGS`; prettier/eslint clean.

- [ ] **Step 5: Verify visually, including the nullable cases**

At **390×844**, open `/tracks`:
- Each row is a single tappable item: thumbnail, title, `artist · album`,
  duration, and a `⋮` actions button.
- **No horizontal scrolling anywhere on the page.**
- Tapping a row plays it, exactly as clicking a table row does on desktop.
- Long-pressing / tapping `⋮` opens the existing track context menu.
- The currently-playing row is still visually distinguished.

Then check the Review Focus cases specifically. Find or filter for:
- **a track with no cover** — a muted grey square renders, not a broken image;
- **a track with no artist** — the secondary line shows just the album, or is
  absent entirely, and the row does not collapse;
- **a very long title** — it truncates with an ellipsis on one line; the
  duration and `⋮` stay on screen.

At **1440×900**: `/tracks` is the unchanged table.

---

## Task 4: Album, artist and playlist mobile rows

Same shape as Task 3, three more domains. Batched because the work is identical
in form and a reviewer would accept or reject all three together.

**Files:**
- Create: `apps/web/src/lib/components/albums/album-mobile-row.svelte`
- Create: `apps/web/src/lib/components/artists/artist-mobile-row.svelte`
- Create: `apps/web/src/lib/components/playlists/playlist-mobile-row.svelte`
- Modify: `apps/web/src/routes/(protected)/albums/+page.svelte`
- Modify: `apps/web/src/routes/(protected)/artists/+page.svelte`
- Modify: `apps/web/src/routes/(protected)/playlists/+page.svelte`
- Modify: `apps/web/src/routes/(protected)/collections/+page.svelte`

**Interfaces:**
- Consumes: the `mobileRow` prop from Task 2; the response types already
  imported by each screen; the existing `AlbumActions` and `ArtistActions`
  components.
- Produces: `AlbumMobileRow { album }`, `ArtistMobileRow { artist }`,
  `PlaylistMobileRow { playlist }`.

- [ ] **Step 1: Create the album row**

Create `apps/web/src/lib/components/albums/album-mobile-row.svelte`:

```svelte
<script lang="ts">
	import AlbumActions from './album-actions.svelte';

	type Props = {
		album: { id: string; title: string; coverUrl?: string | null; artist?: { name: string } | null };
	};
	let { album }: Props = $props();
</script>

<div class="flex items-center gap-3 px-3 py-2">
	{#if album.coverUrl}
		<img src={album.coverUrl} alt="" class="size-10 shrink-0 rounded object-cover" />
	{:else}
		<div class="size-10 shrink-0 rounded bg-muted"></div>
	{/if}

	<div class="flex min-w-0 flex-1 flex-col">
		<span class="truncate text-sm">{album.title}</span>
		{#if album.artist}
			<span class="truncate text-xs text-muted-foreground">{album.artist.name}</span>
		{/if}
	</div>

	<div class="shrink-0" data-no-focus>
		<AlbumActions {album} />
	</div>
</div>
```

If `AlbumActions` requires a fuller album type than the one above, widen the
`Props` type to the response type the screen already imports rather than casting.

- [ ] **Step 2: Create the artist row**

Create `apps/web/src/lib/components/artists/artist-mobile-row.svelte`:

```svelte
<script lang="ts">
	import ArtistActions from './artist-actions.svelte';

	type Props = { artist: { id: string; name: string } };
	let { artist }: Props = $props();
</script>

<div class="flex items-center gap-3 px-3 py-2">
	<div class="flex min-w-0 flex-1 flex-col">
		<span class="truncate text-sm">{artist.name}</span>
	</div>

	<div class="shrink-0" data-no-focus>
		<ArtistActions {artist} />
	</div>
</div>
```

- [ ] **Step 3: Create the playlist row**

Create `apps/web/src/lib/components/playlists/playlist-mobile-row.svelte`:

```svelte
<script lang="ts">
	type Props = { playlist: { id: string; name: string; trackCount?: number | null } };
	let { playlist }: Props = $props();
</script>

<div class="flex items-center gap-3 px-3 py-2">
	<div class="flex min-w-0 flex-1 flex-col">
		<span class="truncate text-sm">{playlist.name}</span>
		{#if playlist.trackCount != null}
			<span class="truncate text-xs text-muted-foreground">
				{playlist.trackCount} tracks
			</span>
		{/if}
	</div>
</div>
```

Check `playlists/columns.ts` for the actual track-count field name before
writing this; if it is named differently, use the real name rather than adding
an alias.

- [ ] **Step 4: Wire each row into its screen**

In each screen, add the import, define a snippet, and pass it — the same shape
as Task 3 Step 2:

- `albums/+page.svelte` → `AlbumMobileRow`, `mobileRow={albumMobileRow}`
- `artists/+page.svelte` → `ArtistMobileRow`, `mobileRow={artistMobileRow}`
- `playlists/+page.svelte` → `PlaylistMobileRow`, `mobileRow={playlistMobileRow}`
- `collections/+page.svelte` → `AlbumMobileRow` (collections list albums)

If `collections/+page.svelte` lists something other than albums, use the row
type that matches its data rather than forcing the album row.

- [ ] **Step 5: Verify**

```bash
bun run check && bun run lint
```

Expected: `0 ERRORS 0 WARNINGS`; prettier/eslint clean.

- [ ] **Step 6: Verify visually**

At **390×844**, open `/albums`, `/artists`, `/playlists`, `/collections`:
- Each renders list rows, not a table; no horizontal scrolling.
- Tapping a row navigates to its detail page.
- Actions menus open where present.
- An album with no cover shows the muted placeholder.
- A long album or artist name truncates on one line.

At **1440×900**: all four are unchanged tables.

---

## Task 5: The mini-player

**Files:**
- Modify: `apps/web/src/lib/components/player/player-bar.svelte`
- Modify: `apps/web/src/routes/(protected)/+layout.svelte`

**Interfaces:**
- Consumes: the existing `PlayerSeek` with `variant="bar"` (already a 1px
  progress line pinned to the footer's top edge, with an invisible range input
  for scrubbing); `player.isPlaying`, `player.toggle()`.
- Produces: nothing other tasks consume.

- [ ] **Step 1: Hide desktop-only controls below `md`**

In `apps/web/src/lib/components/player/player-bar.svelte`, the footer's right
group holds the time readout, `PlayerVolume`, `TrackActions` and the queue
button. Wrap that whole right-hand `div` so it disappears on mobile — change its
class from:

```svelte
		<div class="flex flex-1 items-center justify-end gap-2">
```

to:

```svelte
		<div class="hidden flex-1 items-center justify-end gap-2 md:flex">
```

Volume is dropped rather than relocated: phones have hardware volume, and the
media-session work from P0 puts transport controls on the lockscreen and in the
notification shade.

- [ ] **Step 2: Replace the full controls with play/pause on mobile**

The middle group currently renders the full `PlayerControls` (shuffle, previous,
play, next, repeat), which is far too wide for 390px. Change:

```svelte
		<div class="flex items-center gap-1">
			<PlayerControls />
		</div>
```

to:

```svelte
		<div class="hidden items-center gap-1 md:flex">
			<PlayerControls />
		</div>

		<!--
			Mobile transport: play/pause only. Skip lives in the full-screen view
			and the notification. `data-no-focus` keeps the bar's click handler
			from also expanding the player when this button is tapped.
		-->
		<Button
			size="icon"
			variant="ghost"
			class="size-11 shrink-0 md:hidden"
			onclick={() => player.toggle()}
			aria-label={player.isPlaying ? 'Pause' : 'Play'}
			data-no-focus
		>
			{#if player.isPlaying}
				<Icons.Pause />
			{:else}
				<Icons.Play />
			{/if}
		</Button>
```

Check `$lib/components/ui/icons` for the actual play/pause icon names before
writing this — reuse whatever `PlayerControls` already uses rather than
inventing names.

- [ ] **Step 3: Hide the favourite button on mobile**

Still in the left group, the `FavoriteButton` competes for width with the title
at 390px. Change its class from `size-8 shrink-0` to
`hidden size-8 shrink-0 md:block`. It remains available in the full-screen view.

- [ ] **Step 4: Clear the gesture bar**

Add a bottom safe-area inset to the footer so the bar does not sit under the
home indicator. Change the footer's class from:

```
fixed inset-x-0 bottom-0 z-50 flex h-20 cursor-pointer items-center gap-4 border-t bg-background px-4
```

to:

```
fixed inset-x-0 bottom-0 z-50 flex h-20 cursor-pointer items-center gap-4 border-t bg-background px-4 pb-[env(safe-area-inset-bottom)]
```

- [ ] **Step 5: Keep content clear of the bar**

In `apps/web/src/routes/(protected)/+layout.svelte`, the inset and sidebar both
use `pb-20`, which no longer accounts for the safe-area inset. Change both
occurrences from `'pb-20'` to:

```ts
'pb-[calc(5rem+env(safe-area-inset-bottom))]'
```

`5rem` is `h-20`, matching the footer.

- [ ] **Step 6: Verify**

```bash
bun run check && bun run lint
```

Expected: `0 ERRORS 0 WARNINGS`; prettier/eslint clean.

- [ ] **Step 7: Verify visually**

At **390×844**, with a track playing:
- The bar shows: cover, title, artist, one large play/pause button. No volume,
  no queue button, no time readout, no track actions.
- The play/pause button toggles playback and does **not** open the full-screen
  view.
- Tapping elsewhere on the bar **does** open the full-screen view.
- A thin progress line runs along the bar's top edge and advances during playback.
- The last row of the list above is not hidden behind the bar.
- A track with no cover shows no broken image.

**On a real device** (the responsive emulator cannot show this): the bar sits
above the gesture bar, not under it.

Note one thing to watch: `PlayerSeek variant="bar"` puts a 16px-tall invisible
range input across the top edge of the footer. On touch, check whether tapping
near the top of the bar scrubs instead of expanding the player — and whether
that is acceptable or needs the hit area reduced on mobile. Report what you
observe rather than changing it unilaterally.

At **1440×900**: the bar is completely unchanged — volume, queue, actions,
times, full controls, favourite all present.

---

## Task 6: Full-screen player on mobile

**Files:**
- Modify: `apps/web/src/lib/components/player/player-focused.svelte`

**Interfaces:**
- Consumes: nothing new.
- Produces: nothing other tasks consume.

- [ ] **Step 1: Tighten spacing and type below `md`**

The root container is sized for a desktop viewport. Change its base classes
from:

```
fixed inset-0 z-[60] flex flex-col items-center justify-center gap-8 bg-background p-8
```

to:

```
fixed inset-0 z-[60] flex flex-col items-center justify-center gap-4 bg-background p-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))] md:gap-8 md:p-8
```

Change the title from `text-3xl font-semibold` to
`text-xl font-semibold md:text-3xl`, and the artist line from
`text-lg text-muted-foreground` to `text-base text-muted-foreground md:text-lg`.

- [ ] **Step 2: Size the close button for touch**

The close button is positioned `top-6 right-6`. Change its class to include
`size-11 md:size-9`, and move it clear of the status bar by changing `top-6` to
`top-[calc(1.5rem+env(safe-area-inset-top))]`.

- [ ] **Step 3: Hide the volume control on mobile**

Find the `PlayerVolume` usage in this file and wrap or class it
`hidden md:flex` (matching however it is currently laid out). Hardware volume
buttons cover this on a phone.

The `onwheel={onVolumeWheel}` handler on the container can stay — touch devices
never fire wheel events, and removing it would change desktop behaviour.

- [ ] **Step 4: Verify**

```bash
bun run check && bun run lint
```

Expected: `0 ERRORS 0 WARNINGS`; prettier/eslint clean.

- [ ] **Step 5: Verify visually**

At **390×844**, tap the mini-player to open the full view:
- The cover, title, artist, seek bar and transport controls all fit without
  scrolling.
- The title does not overflow or wrap to three lines.
- The close button is comfortably tappable and clear of the status bar.
- No volume slider.
- Transport controls work.

At **1440×900**: the full-screen view is unchanged — large type, generous
padding, volume present, idle-hiding still works.

---

## Task 7: Touch targets and the remaining screens

**Files:**
- Modify: `apps/web/src/routes/(protected)/+page.svelte` (home)
- Modify: `apps/web/src/routes/(protected)/search/+page.svelte`
- Modify: `apps/web/src/routes/(protected)/tags/+page.svelte`
- Modify: `apps/web/src/lib/components/home/home-card.svelte` and
  `carousel-section.svelte` as needed

**Interfaces:**
- Consumes: nothing.
- Produces: nothing.

These screens are flex-based — the entire app contains a single `grid-cols-2` —
so they reflow acceptably already. This task is a targeted pass, not a rewrite.

- [ ] **Step 1: Audit each screen at 390px**

Open `/`, `/search` and `/tags` at **390×844** and write down, for each, any
instance of: horizontal scrolling on the page itself (carousels scrolling
horizontally are fine and intended), text overflowing its container, controls
smaller than 44px, or content hidden behind the player bar.

Record the list before changing anything — it is the scope of Steps 2–3.

- [ ] **Step 2: Fix what the audit found**

Apply the minimum fix per item, `md:`-prefixed so desktop is untouched:
- overflowing text → add `min-w-0` to the flex parent and `truncate` to the text
- cramped horizontal rows → allow wrapping with `flex-wrap`
- undersized controls → `size-11 md:size-9`
- fixed widths that exceed the viewport → `w-full md:w-[original]`

Do not restructure layouts or introduce new components.

- [ ] **Step 3: Size remaining touch targets**

Two known controls need it regardless of the audit, both below `md` only:
- the `⋮` actions buttons inside the mobile rows from Tasks 3 and 4
- navigation items inside the sidebar sheet

Apply `size-11 md:size-9` (or `min-h-11 md:min-h-0` for full-width sheet rows).

- [ ] **Step 4: Verify**

```bash
bun run check && bun run lint
```

Expected: `0 ERRORS 0 WARNINGS`; prettier/eslint clean.

- [ ] **Step 5: Full sweep**

At **390×844**, walk every in-scope screen: `/`, `/tracks`, `/albums`,
`/artists`, `/playlists`, `/collections`, `/search`, `/tags`, plus one album,
artist, playlist and collection detail page.

For each: no horizontal page scrolling, no text overflow, nothing behind the
player bar, every control comfortably tappable, navigation reachable.

At **1440×900**, walk the same list and confirm each is visually identical to
before this branch.

---

## Verification checklist

Run before declaring P2 done:

- [ ] `bun run check` — 0 errors, 0 warnings
- [ ] `bun run lint` — clean
- [ ] Navigation reachable on a phone (the bug this work exists to fix)
- [ ] All 8 in-scope list screens render rows, not tables, at 390px
- [ ] All 6 admin screens still render tables at 390px (they opted out)
- [ ] No horizontal page scrolling on any in-scope screen at 390px
- [ ] Mini-player: play/pause works, tap expands, progress line advances
- [ ] Full-screen player fits without scrolling at 390×844
- [ ] Tracks with no cover / no artist / very long titles all render correctly
- [ ] Empty list renders "No results."
- [ ] Resizing across 768px live does not throw or orphan a context menu
- [ ] **On a real device:** nothing sits under the gesture bar or the notch
- [ ] Every screen at 1440×900 is visually identical to `main`
