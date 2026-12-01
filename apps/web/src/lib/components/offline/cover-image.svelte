<script lang="ts">
	import { useCoverUrl } from '$lib/offline/cover-url.svelte';
	import type { CoverSource } from '$lib/offline/resolve-cover-url';
	import { cn } from '$lib/utils';

	let {
		source,
		class: className,
		alt = '',
	}: {
		source: CoverSource | null;
		class?: string;
		alt?: string;
	} = $props();

	const cover = useCoverUrl(() => source);
</script>

{#if cover.url}
	<img src={cover.url} {alt} class={cn('object-cover', className)} />
{:else}
	<div class={cn('bg-muted', className)}></div>
{/if}
