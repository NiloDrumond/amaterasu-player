<script lang="ts">
	import type { CoverSource } from '$lib/offline/resolve-cover-url';
	import CoverImage from './cover-image.svelte';

	let {
		name,
		href,
		detail,
		progress,
		cover,
	}: {
		name: string;
		href: string;
		detail: string;
		/** 0..1 while something in this row is downloading, null otherwise. */
		progress: number | null;
		cover: CoverSource | null;
	} = $props();
</script>

<a
	{href}
	class="flex min-h-11 flex-col justify-center gap-1 border-b px-2 py-2 transition-colors hover:bg-muted/50 md:min-h-0"
>
	<div class="flex items-center gap-3">
		<CoverImage source={cover} class="size-8 shrink-0 rounded" />
		<span class="flex-1 truncate text-sm font-medium">{name}</span>
		<span class="text-xs text-muted-foreground tabular-nums">{detail}</span>
	</div>
	{#if progress !== null}
		<div
			class="h-0.5 overflow-hidden bg-muted"
			role="progressbar"
			aria-label="Downloading {name}"
			aria-valuemin={0}
			aria-valuemax={100}
			aria-valuenow={Math.round(progress * 100)}
		>
			<div class="h-full bg-primary" style:width="{progress * 100}%"></div>
		</div>
	{/if}
</a>
