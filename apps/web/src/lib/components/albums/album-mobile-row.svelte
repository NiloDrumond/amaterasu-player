<script lang="ts">
	import { mediaUrl } from '$lib/config';
	import type { AlbumResponse } from '$lib/bindings/response/album/album-response';
	import AlbumActions from './album-actions.svelte';

	type Props = { album: AlbumResponse };
	let { album }: Props = $props();

	// `artist` and `coverUrl` are both nullable; `date` is a string or null.
	const secondary = $derived(
		[album.artist?.name, album.date?.slice(0, 4)].filter(Boolean).join(' · '),
	);
</script>

<div class="flex items-center gap-3 px-3 py-2">
	{#if album.coverUrl}
		<img src={mediaUrl(album.coverUrl)} alt="" class="size-10 shrink-0 rounded object-cover" />
	{:else}
		<div class="size-10 shrink-0 rounded bg-muted"></div>
	{/if}

	<!-- min-w-0 lets a long title truncate instead of pushing the actions off-screen. -->
	<div class="flex min-w-0 flex-1 flex-col">
		<span class="truncate text-sm">{album.title}</span>
		{#if secondary}
			<span class="truncate text-xs text-muted-foreground">{secondary}</span>
		{/if}
	</div>

	<div class="shrink-0" data-no-focus>
		<AlbumActions id={album.id} />
	</div>
</div>
