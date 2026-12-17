<script lang="ts">
	import { mediaUrl } from '$lib/config';
	import { tracksColumns } from '$lib/components/tracks/columns';
	import DataTable from '$lib/components/ui/data-table/data-table.svelte';
	import TrackMobileRow from '$lib/components/tracks/track-mobile-row.svelte';
	import { Button } from '$lib/components/ui/button';
	import { getPlayer } from '$lib/player/player.svelte';
	import { formatMilliseconds } from '$lib/utils/date';
	import { shuffle } from '$lib/utils/shuffle';
	import { Icons } from '$lib/components/ui/icons';
	import AddToPlaylistDialog from '$lib/components/playlists/add-to-playlist-dialog.svelte';
	import TagPickerDialog from '$lib/components/tags/tag-picker-dialog.svelte';
	import { page } from '$app/state';
	import DetailHero from '$lib/components/detail-hero.svelte';
	import DownloadAlbumButton from '$lib/components/offline/download-album-button.svelte';
	import { usePageItem } from '$lib/state/page-heading.svelte';

	let { data } = $props();
	usePageItem(() => data.album.title);
	const player = getPlayer();
	const isAdmin = $derived(page.data.user?.role === 'admin');

	let addToPlaylistOpen = $state(false);
	let tagsOpen = $state(false);

	const albumColumns = tracksColumns.filter((col) => col.id !== 'album');

	function play() {
		player.playQueue(data.tracks, 0, { albumId: data.album.id });
	}

	function shufflePlay() {
		player.playQueue(shuffle(data.tracks), 0, { albumId: data.album.id });
	}

	function playNext() {
		player.playNext(data.tracks, { albumId: data.album.id });
	}

	function playLater() {
		player.playLater(data.tracks, { albumId: data.album.id });
	}

	const year = $derived(data.album.date ? data.album.date.slice(0, 4) : null);
	const duration = $derived(formatMilliseconds(Number(data.album.totalDurationMs)));
</script>

<div class="flex flex-col gap-6 p-4 md:p-6">
	<DetailHero
		eyebrow="Album"
		title={data.album.title}
		meta={[year, `${String(data.album.trackCount)} tracks`, duration].filter(Boolean).join(' · ')}
	>
		{#snippet art()}
			{#if data.album.coverUrl}
				<img
					src={mediaUrl(data.album.coverUrl)}
					alt={data.album.title}
					class="size-full object-cover"
				/>
			{:else}
				<Icons.Music class="size-16 opacity-30" />
			{/if}
		{/snippet}
		{#snippet secondary()}
			{#if data.album.artist}
				<a
					href="/artists/{data.album.artist.id}"
					class="w-fit text-sm text-muted-foreground transition-colors hover:text-foreground"
				>
					{data.album.artist.name}
				</a>
			{/if}
		{/snippet}
	</DetailHero>

	<div class="flex flex-row flex-wrap items-center gap-2">
		<Button onclick={play} class="gap-2">
			<Icons.Play class="size-4" />
			Play
		</Button>
		<Button variant="ghost" onclick={shufflePlay} class="gap-2">
			<Icons.Shuffle class="size-4" />
			Shuffle
		</Button>
		<Button variant="ghost" onclick={playNext} class="gap-2">
			<Icons.PlayNext class="size-4" />
			Play Next
		</Button>
		<Button variant="ghost" onclick={playLater} class="gap-2">
			<Icons.AddToQueue class="size-4" />
			Play Later
		</Button>
		<Button variant="ghost" onclick={() => (addToPlaylistOpen = true)} class="gap-2">
			<Icons.AddToList class="size-4" />
			Add to Playlist
		</Button>
		<Button variant="ghost" onclick={() => (tagsOpen = true)} class="gap-2">
			<Icons.Tag class="size-4" />
			Edit Tags
		</Button>
		<DownloadAlbumButton album={data.album} tracks={data.tracks} />
		{#if isAdmin}
			<Button
				variant="ghost"
				onclick={() => window.open(`/admin/albums/${data.album.id}`, '_blank', 'noopener')}
				class="gap-2"
			>
				<Icons.Edit class="size-4" />
				Edit (admin)
			</Button>
		{/if}
	</div>

	<AddToPlaylistDialog
		tracks={data.tracks}
		bind:open={addToPlaylistOpen}
		onClose={() => (addToPlaylistOpen = false)}
	/>

	<TagPickerDialog entity="album" entityId={data.album.id} bind:open={tagsOpen} />

	<DataTable
		storageKey="album:tracks"
		data={data.tracks}
		columns={albumColumns}
		groupBy={(track) => track.disc}
		onRowClick={(_, index) => player.playQueue(data.tracks, index, { albumId: data.album.id })}
		isRowPlaying={(row) => row.id === player.currentTrack?.id}
	>
		{#snippet groupHeader(disc)}
			Disc {disc ?? '—'}
		{/snippet}
		{#snippet mobileRow({ row })}
			<TrackMobileRow track={row} />
		{/snippet}
	</DataTable>
</div>
