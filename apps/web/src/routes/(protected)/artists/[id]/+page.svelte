<script lang="ts">
	import { albumsColumns } from '$lib/components/albums/columns.js';
	import { tracksColumns } from '$lib/components/tracks/columns';
	import DataTable from '$lib/components/ui/data-table/data-table.svelte';
	import AlbumMobileRow from '$lib/components/albums/album-mobile-row.svelte';
	import TrackMobileRow from '$lib/components/tracks/track-mobile-row.svelte';
	import { Button } from '$lib/components/ui/button';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { getPlayer } from '$lib/player/player.svelte';
	import { Icons } from '$lib/components/ui/icons';
	import DetailHero from '$lib/components/detail-hero.svelte';
	import { usePageItem } from '$lib/state/page-heading.svelte';

	let { data } = $props();
	usePageItem(() => data.artist.name);
	const player = getPlayer();
	const isAdmin = $derived(page.data.user?.role === 'admin');

	const artistAlbumColumns = albumsColumns.filter((col) => col.id !== 'artist');
	const artistTrackColumns = tracksColumns.filter(
		(col) => !('accessorKey' in col && col.accessorKey === 'artist'),
	);
</script>

<div class="flex flex-col gap-6 p-4 md:p-6">
	<DetailHero
		eyebrow="Artist"
		title={data.artist.name}
		meta={`${String(data.artist.albumCount)} ${Number(data.artist.albumCount) === 1 ? 'album' : 'albums'}`}
	>
		{#snippet art()}
			<Icons.Artist class="size-16 opacity-30" />
		{/snippet}
	</DetailHero>

	{#if isAdmin}
		<div class="flex flex-row flex-wrap items-center gap-2">
			<Button
				variant="ghost"
				onclick={() => window.open(`/admin/artists/${data.artist.id}`, '_blank', 'noopener')}
				class="gap-2"
			>
				<Icons.Edit class="size-4" />
				Edit (admin)
			</Button>
		</div>
	{/if}

	<DataTable
		storageKey="artist:albums"
		data={data.albums}
		columns={artistAlbumColumns}
		onRowClick={(row) => goto(`/albums/${row.id}`)}
	>
		{#snippet mobileRow({ row })}
			<AlbumMobileRow album={row} />
		{/snippet}
	</DataTable>

	<DataTable
		storageKey="artist:tracks"
		data={data.tracks}
		columns={artistTrackColumns}
		onRowClick={(_, index) => player.playQueue(data.tracks, index)}
	>
		{#snippet mobileRow({ row })}
			<TrackMobileRow track={row} />
		{/snippet}
	</DataTable>
</div>
