<script lang="ts">
	import type { ArtistResponse } from '$lib/bindings/response/artist/artist-response';
	import ArtistActions from './artist-actions.svelte';

	type Props = { artist: ArtistResponse };
	let { artist }: Props = $props();

	// Counts arrive as bigint from ts-rs; Number() is safe for display sizes.
	const secondary = $derived(
		`${Number(artist.albumCount)} albums · ${Number(artist.trackCount)} tracks`,
	);
</script>

<div class="flex items-center gap-3 px-3 py-2">
	<div class="flex min-w-0 flex-1 flex-col">
		<span class="truncate text-sm">{artist.name}</span>
		<span class="truncate text-xs text-muted-foreground">{secondary}</span>
	</div>

	<div class="shrink-0" data-no-focus>
		<ArtistActions id={artist.id} />
	</div>
</div>
