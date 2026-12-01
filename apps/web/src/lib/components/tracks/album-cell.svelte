<script lang="ts">
	import CoverImage from '$lib/components/offline/cover-image.svelte';
	import { albumCover } from '$lib/offline/resolve-cover-url';
	import { page } from '$app/state';
	import type { TrackAlbumResponse } from '$lib/bindings/response/track/track-album-response';

	type AlbumCellProps = {
		album: TrackAlbumResponse;
	};
	let { album }: AlbumCellProps = $props();

	const base = $derived(page.url.pathname.startsWith('/admin') ? '/admin/albums' : '/albums');
</script>

<a href={`${base}/${album.id}`} class="flex flex-row items-center gap-2">
	<CoverImage source={albumCover(album)} class="size-8 shrink-0" alt={album.title} />
	<span class="overflow-hidden text-ellipsis">
		{album.title}
	</span>
</a>
