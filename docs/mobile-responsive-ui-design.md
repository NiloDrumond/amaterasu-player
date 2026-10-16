# Mobile Responsive UI Design

Sub-project **P2** of the Android app work described in
`docs/android-app-design.md`.

## Context

Amaterasu's UI is desktop-only. Of the 17 files carrying responsive Tailwind
utilities, most are vendored shadcn primitives; only four are application
screens. The app assumes a wide viewport throughout.

**This is not a polish problem.** The sidebar primitive already collapses to an
off-canvas sheet below 768px, but no `Sidebar.Trigger` is rendered anywhere in
the application — so on a phone there is currently no way to open it, and
navigation is simply unreachable. Everything else here is quality of life; that
is a broken primary flow.

The immediate motivation is the Android app: P0 confirmed the packaging
approach works and background playback is solid, so the app will be used on a
phone in earnest. But this sub-project stands on its own — it is equally a fix
for using the web app from a phone browser, and requires none of the SPA
conversion (P1) or offline work (P5) to be useful.

### Intent

Make the existing application genuinely usable one-handed on a phone. This is
**not** a separate mobile product: the desktop experience must be unchanged,
and the same screens, data and interactions serve both. Success is browsing,
searching, queueing and playing from a phone without pinching, hunting or
horizontal scrolling.

Density is preserved deliberately — this codebase is compact by preference, and
the mobile treatment should not introduce whitespace, hero sections, or
navigation affordances that duplicate what the sidebar already provides.

## What the exploration found

Three facts shaped every decision below.

- **The sidebar's mobile mode already exists.** `ui/sidebar/sidebar.svelte`
  renders a `Sheet` when `sidebar.isMobile` is true, driven by `IsMobile`
  (`hooks/is-mobile.svelte.ts`, breakpoint 768px). The missing piece is only the
  trigger.
- **One component drives fourteen screens.** `ui/data-table/data-table.svelte`
  (362 lines) renders every list in the app — tracks, albums, artists,
  collections, playlists and all six admin lists — configured by four
  `columns.ts` files. A mobile treatment there covers all of them at once.
- **A full-screen player already exists.** `player/player-focused.svelte` is a
  centred column with a 60vh cover, title/artist, seek and controls, opened by
  clicking the player bar. It needs adaptation, not construction.

Layouts elsewhere are flex-based — the entire application contains a single
`grid-cols-2` — so the remaining screens reflow acceptably and need spacing and
type adjustments rather than restructuring.

## Decisions

### Lists become list rows, not squeezed tables

Below `md`, each row renders as a compact two-line list item: thumbnail,
primary line (title), secondary line (artist · album · duration), and the
existing per-domain context menu behind a trailing `⋮`. Columns stop existing
rather than being narrowed.

Rejected: horizontal scrolling (a table inside a vertically scrolling page is
unpleasant on touch, and the track list is the most-used screen in the app) and
priority-based column hiding (even three columns are cramped at 400px, and it
means tuning breakpoints across four `columns.ts` files).

### Navigation is a hamburger into the existing sheet

A slim top bar, visible below `md` only, carries a `Sidebar.Trigger` and the
current section name.

Rejected: a bottom tab bar. The player bar already owns the bottom of the
screen at `h-20`; stacking a second fixed bar spends roughly 120px of a ~700px
viewport, and it would duplicate navigation the sidebar already provides. A
hybrid of both carries the same vertical cost plus two navigation surfaces to
maintain.

No search field in the top bar — the command palette already covers search, and
a second affordance for it would be duplication.

### The mini-player is cover, text, play/pause, and a progress line

Below `md`, the player bar shows a cover thumbnail, two-line title/artist, one
40px play/pause button, and a 2px progress line along the bar's top edge.
The seek scrubber, the queue button and track actions are hidden here but one
tap away in the full-screen view, which the bar's existing click handler
already opens.

Volume is the exception: it is dropped from both surfaces rather than
relocated, because phones have hardware volume keys, and with P0's
media-session work the lockscreen and notification carry transport controls
too. There is deliberately no software volume control anywhere below `md`.

The title scrolls when it does not fit. Truncation is the usual answer, but the
bar is the one place the full title can't be recovered by hovering or opening
something, and a large share of real tracks overflow it — so the text cycles
past instead, the way YouTube Music's does. It is measured rather than assumed:
a title that fits is left alone, and `prefers-reduced-motion` falls back to the
ellipsis. The full-screen heading shares the component; few titles overflow at
that size, but the ones that do have nowhere else to be read either. Scroll rate
defaults to twice the rendered font size rather than a fixed px/s, so the 30px
heading and the 16px bar read at the same pace.

Rejected: adding skip buttons (three touch targets plus a thumbnail and two text
lines truncates the title hard at 400px) and a controls-free status bar
(pausing is the most common in-app action and should not cost two taps).

### Layout switching is CSS-first, JavaScript only where the DOM differs

CSS breakpoints handle everything structural — spacing, type scale, visibility,
touch target sizing, the top bar. `IsMobile` is used for exactly one thing: the
table-to-list-rows switch, where the markup genuinely differs rather than just
its styling.

**Known cost:** `IsMobile` is a `MediaQuery` and resolves client-side only. The
app is still server-rendered until P1, so on a phone the table renders on the
server and swaps to list rows after hydration — a visible flash on first load.
This is accepted because the sidebar already behaves this way today, the page
sits behind a login, and P1 removes SSR entirely, at which point the flash
disappears without further work.

Rejected: rendering both layouts and toggling with `hidden`/`md:hidden` (builds
every row's cells twice — at the 50-row page cap that is ~100 row subtrees
including covers and context menus — and forces each cell component to work in
two very different layouts), and CSS reflow of `tr`/`td` into blocks (fights
TanStack's markup and does not handle the richer cells, such as the cover
thumbnail and tags cell, cleanly).

## Architecture

### New components

| File | Responsibility |
|---|---|
| `components/mobile-top-bar.svelte` | Sticky top bar below `md`: sidebar trigger + section label |
| `components/tracks/track-mobile-row.svelte` | Two-line list item for a track |
| `components/albums/album-mobile-row.svelte` | Two-line list item for an album |
| `components/artists/artist-mobile-row.svelte` | Two-line list item for an artist |
| `components/playlists/playlist-mobile-row.svelte` | Two-line list item for a playlist |

### Modified

| File | Change |
|---|---|
| `ui/data-table/data-table.svelte` | Accept `mobileRow?: Snippet<[row]>`; when `IsMobile` and the snippet is present, render a list of those instead of the table |
| `routes/(protected)/+layout.svelte` | Render the top bar; widen `Sidebar.Inset` bottom padding to mini-player height plus safe-area inset |
| `player/player-bar.svelte` | Mobile branch: cover, text, play/pause, progress line |
| `player/player-focused.svelte` | Tighter padding and type below `md`; drop volume and wheel handling; safe-area insets |
| `app.html` | Add `viewport-fit=cover` so safe-area insets resolve |

The data-table's mobile path is additive: when no `mobileRow` snippet is
supplied it renders exactly as it does today, which is how admin screens keep
their tables without extra work.

Sorting and pagination controls are unchanged — they are already compact enough
for a phone.

### Cross-cutting

- **Touch targets:** 40px minimum below `md` only (`size-10 md:size-8`), so
  desktop density is unaffected. Applies to the mini-player controls, row `⋮`
  menus, and sheet navigation items. Below the 44px both Apple and Android
  recommend, deliberately: tested on a real device the extra 4px bought nothing
  and cost noticeable width in a bar that also has to fit a title.
- **Safe areas:** the top bar adds `env(safe-area-inset-top)` to its padding and
  the player bar adds `env(safe-area-inset-bottom)`. Without these the
  mini-player sits under the gesture bar on most modern phones.
- **Breakpoint:** a single tier at 768px, matching the existing `IsMobile`.

## Testing

There is no component-test infrastructure in this repository: the vitest config
lives in `apps/web/vite.config.ts` and sets `environment: 'node'` with no jsdom,
and the existing tests cover pure logic only. Nothing in this sub-project is pure logic worth unit-testing — it
is layout.

Verification is therefore:

1. `bun run check` (svelte-check) — no type or a11y regressions
2. `bun run lint` — prettier and eslint clean
3. A manual pass on a real phone: navigation reachable, each list screen
   renders rows, the mini-player and full-screen player behave, nothing sits
   under the gesture bar, and no horizontal scrolling on any in-scope screen
4. A desktop regression check — the same screens at full width, confirming
   nothing changed

Standing up jsdom and `@testing-library/svelte` was considered and deferred: it
is a real ongoing cost, and tests asserting the presence of Tailwind classes
prove little while breaking on every refactor. If component testing is wanted,
it should be adopted deliberately as its own decision, not smuggled in here.

## Scope

**In:** the eight user-facing list screens (tracks, albums, artists,
collections, playlists, and the album/artist/collection/playlist detail pages),
navigation, the player in both collapsed and full-screen states, home, search
and tags.

**Out, deliberately:**

- **The six admin screens** (`admin/tracks`, `admin/albums`, `admin/artists`,
  `admin/users`, `admin/review`, and admin detail pages). They keep their
  tables in a horizontal-scroll container. Library administration and
  MusicBrainz reconciliation are not phone tasks, and four more mobile row
  components for screens nobody opens on a phone is premature work.
- **Landscape-specific layouts.** Portrait is the target; landscape gets
  whatever the breakpoints produce.
- **Tablet-specific treatment.** One breakpoint until something demonstrably
  looks wrong between 768px and desktop.
- **Gestures** — swipe-to-queue, swipe between tracks, pull-to-refresh. Each is
  its own interaction design problem, and none of them addresses the reason
  this work is urgent.

## Relationship to other sub-projects

- **Independent of P1 (SPA conversion).** Nothing here requires it. P1 does
  remove the hydration flash described above, for free.
- **Precedes P4/P5.** An offline Downloads view will use the same list-row
  treatment, so the mobile row components are reused rather than reinvented.
- **P0 already landed the Media Session work**
  (`player/media-session.svelte.ts`), so lockscreen and notification transport
  controls exist independently of anything in this document.
