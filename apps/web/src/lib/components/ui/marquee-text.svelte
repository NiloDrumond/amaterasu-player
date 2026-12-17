<script lang="ts">
	import { MediaQuery } from 'svelte/reactivity';
	import { cn } from '$lib/utils';

	type Props = {
		text: string;
		class?: string;
		/**
		 * Scroll rate in pixels per second. Defaults to twice the rendered font
		 * size, so the pace reads the same whether this is the 16px player bar or
		 * the 30px full-screen heading — a fixed px/s rate covers half as many
		 * glyphs per second at the larger size and crawls.
		 */
		speed?: number;
		/** Space between the text and the repeat that trails it, in pixels. */
		gap?: number;
	};

	let { text, class: className, speed, gap }: Props = $props();

	// Share of each cycle spent parked at the start, so the opening words are
	// readable instead of permanently in motion. Must match the `@keyframes`
	// hold below; dividing it out of the duration keeps `speed` honest.
	const HOLD = 0.15;

	const reducedMotion = new MediaQuery('prefers-reduced-motion: reduce');

	let viewport = $state<HTMLElement | null>(null);
	let probe = $state<HTMLElement | null>(null);
	let textWidth = $state(0);
	let available = $state(0);
	let fontSize = $state(0);

	// The 1px slack absorbs subpixel rounding, which otherwise has text that fits
	// exactly declare itself overflowing and crawl for no reason.
	const overflows = $derived(textWidth > available + 1);
	const scrolling = $derived(overflows && !reducedMotion.current);
	const rate = $derived(speed ?? fontSize * 2);
	const space = $derived(gap ?? fontSize * 2.5);
	// A cycle travels the text plus the gap, which lands the repeat exactly where
	// the original began — so the wrap-around has no visible seam.
	const distance = $derived(textWidth + space);
	const duration = $derived(distance / rate / (1 - HOLD));

	$effect(() => {
		if (!viewport || !probe) return;
		// Annotated rather than inferred: the narrowing from the guard above does
		// not survive into `measure`'s closure, and these never get reassigned.
		const host: HTMLElement = viewport;
		const el: HTMLElement = probe;

		// Read so a track change re-measures even when neither box resized: the
		// new title can be longer than the old one inside an identical layout.
		void text;

		let alive = true;
		function measure() {
			if (!alive) return;
			// `scrollWidth` is the full content width in both branches below — the
			// probe is either clipped by `truncate` or sized to its own content
			// inside a `w-max` wrapper — so the two agree and never fight.
			textWidth = el.scrollWidth;
			available = host.clientWidth;
			fontSize = parseFloat(getComputedStyle(el).fontSize) || 0;
		}
		measure();

		// A late webfont swap changes the text width without resizing either box,
		// and in the truncated branch `scrollWidth` growing fires no observer.
		void document.fonts?.ready.then(measure);

		const observer = new ResizeObserver(measure);
		observer.observe(host);
		observer.observe(el);
		return () => {
			alive = false;
			observer.disconnect();
		};
	});
</script>

<div bind:this={viewport} class={cn('overflow-hidden', className)}>
	{#if scrolling}
		<!--
			The repeat is absolutely positioned so it stays out of intrinsic sizing.
			Laid out in flow it would double this element's max-content width, which
			in a shrinking flex row feeds back into `available` and can flip the two
			branches against each other.
		-->
		<div
			class="marquee relative block w-max"
			style:--marquee-distance="{distance}px"
			style:--marquee-duration="{duration}s"
		>
			<!--
				`block` on the probe is not cosmetic: `scrollWidth` reports 0 for a
				non-replaced inline element, so an inline probe here measures as
				zero-width, reads as fitting, and flips straight back.
			-->
			<span bind:this={probe} class="block w-max whitespace-nowrap">{text}</span>
			<span
				class="absolute top-0 whitespace-nowrap"
				style:left="calc(100% + {space}px)"
				aria-hidden="true">{text}</span
			>
		</div>
	{:else}
		<!--
			`w-max max-w-full` rather than a plain block: the box then tracks the
			text while it fits and only pins to the viewport once it doesn't. A box
			pinned at every size would swallow the one transition no observer
			catches — a font growing past the available width without either box
			changing — and leave the title silently truncated.
		-->
		<span bind:this={probe} class="block w-max max-w-full truncate">{text}</span>
	{/if}
</div>

<style>
	.marquee {
		animation: marquee var(--marquee-duration) linear infinite;
	}

	@keyframes marquee {
		0%,
		15% {
			transform: translateX(0);
		}
		100% {
			transform: translateX(calc(-1 * var(--marquee-distance)));
		}
	}
</style>
