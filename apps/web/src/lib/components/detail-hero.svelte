<script lang="ts">
	import type { Snippet } from 'svelte';

	type Props = {
		/** Small uppercase kind label above the name, e.g. "Album". */
		eyebrow: string;
		title: string;
		/** The metadata line, e.g. "1973 · 10 tracks · 42:49". */
		meta: string;
		/** Goes inside the artwork box: an `<img>`, or a placeholder icon. */
		art: Snippet;
		/** Rendered before the title, for a playlist's dynamic-filter marker. */
		titleIcon?: Snippet;
		/** An extra line between title and metadata, e.g. an album's artist link. */
		secondary?: Snippet;
	};

	let { eyebrow, title, meta, art, titleIcon, secondary }: Props = $props();
</script>

<!--
	Two layouts, one markup. Below `md` the artwork centres with the text block
	left-aligned full-width beneath it; from `md` up it is the original row with
	the text beside the art, bottom-aligned.
-->
<div class="flex flex-col items-center gap-4 md:flex-row md:items-end md:gap-6">
	<!--
		The box is uniform across every detail screen — only its contents differ —
		so it lives here rather than being re-declared by each caller.
	-->
	<div
		class="flex size-56 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground shadow-lg md:size-48"
	>
		{@render art()}
	</div>

	<div class="flex w-full min-w-0 flex-col gap-1 md:w-auto">
		<p class="text-xs font-medium tracking-widest text-muted-foreground uppercase">{eyebrow}</p>
		<h1 class="flex items-center gap-2 truncate text-3xl">
			{#if titleIcon}
				{@render titleIcon()}
			{/if}
			<span class="truncate">{title}</span>
		</h1>
		{#if secondary}
			{@render secondary()}
		{/if}
		<p class="text-sm text-muted-foreground">{meta}</p>
	</div>
</div>
