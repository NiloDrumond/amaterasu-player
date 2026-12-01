<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { reorderPlaylistTrack, updatePlaylistFilter } from '$lib/services/playlist-service';
	import { invalidatePlaylistsCache } from '$lib/state/playlists-cache.svelte';
	import { pinPlaylist } from '$lib/services/pin-service';
	import { getPlayer } from '$lib/player/player.svelte';
	import { Button } from '$lib/components/ui/button';
	import { formatMilliseconds } from '$lib/utils/date';
	import { shuffle } from '$lib/utils/shuffle';
	import { toast } from 'svelte-sonner';
	import { draggable, droppable, type DragDropState } from '@thisux/sveltednd';
	import { createAttachmentKey, fromAction } from 'svelte/attachments';
	import { playlistTrackColumns } from '$lib/components/playlists/playlist-track-columns';
	import type { PlaylistTrackResponse } from '$lib/bindings/response/playlist/playlist-track-response';
	import { asTrackResponse } from '$lib/utils/playlist-track';
	import type { FilterNode } from '$lib/bindings/filter/filter-node';
	import PlaylistTrackActions from '$lib/components/playlists/playlist-track-actions.svelte';
	import PlaylistTrackRowContextMenu from '$lib/components/playlists/playlist-track-row-context-menu.svelte';
	import TrackRowContextMenu from '$lib/components/tracks/track-row-context-menu.svelte';
	import { tracksColumns } from '$lib/components/tracks/columns.js';
	import DataTable from '$lib/components/ui/data-table/data-table.svelte';
	import TrackMobileRow from '$lib/components/tracks/track-mobile-row.svelte';
	import FilterBar from '$lib/components/filters/filter-bar.svelte';
	import SearchInput from '$lib/components/filters/search-input.svelte';
	import { getTextSearch, setTextSearch } from '$lib/utils/filter-url';
	import { Icons } from '$lib/components/ui/icons';
	import DetailHero from '$lib/components/detail-hero.svelte';
	import DownloadPlaylistButton from '$lib/components/offline/download-playlist-button.svelte';
	import { usePageItem } from '$lib/state/page-heading.svelte';

	let { data } = $props();
	usePageItem(() => data.playlist.name);
	const player = getPlayer();

	const isDynamic = $derived(data.playlist.playlistType === 'dynamic');
	// Writable derived: tracks `data.playlist.filterDefinition` by default, but
	// `onDynamicFilterChange` assigns to it for optimistic local updates.
	let dynamicFilter: FilterNode | null = $derived(data.playlist.filterDefinition ?? null);

	async function onDynamicFilterChange(next: FilterNode | null) {
		dynamicFilter = next;
		if (!next) return;
		const { error } = await updatePlaylistFilter(fetch, data.playlist.id, {
			filterDefinition: next,
		});
		if (error) {
			toast.error('Failed to update filter');
			return;
		}
		invalidatePlaylistsCache();
		await invalidateAll();
	}

	// Stable attachment keys. Creating these inside `rowProps` would mint a new
	// symbol on every render, tearing down and re-registering the drag and drop
	// handlers each time.
	const dragKey = createAttachmentKey();
	const dropKey = createAttachmentKey();

	// Local override for optimistic drag reorder; null means "use server data"
	let localTracks = $state<PlaylistTrackResponse[] | null>(null);

	const tracks = $derived(localTracks ?? data.tracks);

	function play() {
		player.playQueue(tracks.map(asTrackResponse), 0, { playlistId: data.playlist.id });
	}

	function shufflePlay() {
		player.playQueue(shuffle(tracks.map(asTrackResponse)), 0, {
			playlistId: data.playlist.id,
		});
	}

	function playNext() {
		player.playNext(tracks.map(asTrackResponse), { playlistId: data.playlist.id });
	}

	function playLater() {
		player.playLater(tracks.map(asTrackResponse), { playlistId: data.playlist.id });
	}

	async function handlePin() {
		const { error } = await pinPlaylist(fetch, data.playlist.id);
		if (error) {
			toast.error(error);
		} else {
			toast.success('Pinned to home');
		}
	}

	// For dynamic playlists, the server returns 0 for these aggregates (they're
	// derived from playlist_tracks which dynamic playlists don't use). Compute
	// from the resolved track list instead.
	const trackCount = $derived(isDynamic ? tracks.length : Number(data.playlist.trackCount));
	const totalDurationMs = $derived(
		isDynamic
			? tracks.reduce((sum, t) => sum + t.durationMs, 0)
			: Number(data.playlist.totalDurationMs),
	);
	const duration = $derived(formatMilliseconds(totalDurationMs));

	async function handleDrop(state: DragDropState<unknown>) {
		const { targetContainer, dropPosition } = state;
		// Narrowed, not inferred: `fromAction` erases the action's generic, and
		// the payload is whatever this screen's own draggable set as `dragData`.
		const draggedItem = state.draggedItem as PlaylistTrackResponse | null;
		if (!draggedItem || targetContainer == null) return;

		const draggedPlaylistTrackId = draggedItem.playlistTrackId;
		const targetId = targetContainer;

		if (draggedPlaylistTrackId === targetId) return;

		const current = [...tracks];
		const fromIndex = current.findIndex((t) => t.playlistTrackId === draggedPlaylistTrackId);
		let toIndex = current.findIndex((t) => t.playlistTrackId === targetId);
		if (fromIndex === -1 || toIndex === -1) return;

		if (dropPosition === 'after') toIndex++;

		// Optimistic update
		const updated = [...current];
		const [moved] = updated.splice(fromIndex, 1);
		const adjusted = fromIndex < toIndex ? toIndex - 1 : toIndex;
		updated.splice(adjusted, 0, moved);
		localTracks = updated;

		// Determine afterId: the track immediately before the dragged item in new order.
		// The server queries by track_id (not playlist_track_id), so use .id here.
		const newIndex = updated.findIndex((t) => t.playlistTrackId === draggedPlaylistTrackId);
		const afterTrack = newIndex > 0 ? updated[newIndex - 1] : null;
		const afterId = afterTrack?.id ?? null;

		const { error } = await reorderPlaylistTrack(fetch, data.playlist.id, draggedItem.id, {
			afterId,
		});

		if (error) {
			toast.error('Failed to reorder track');
			localTracks = null;
		} else {
			await invalidateAll();
			localTracks = null;
		}
	}
</script>

<div class="flex flex-col gap-6 p-4 md:p-6">
	<DetailHero
		eyebrow={isDynamic ? 'Dynamic Playlist' : 'Playlist'}
		title={data.playlist.name}
		meta={[`${trackCount} tracks`, duration].filter(Boolean).join(' · ')}
	>
		{#snippet art()}
			{#if isDynamic}
				<Icons.Sparkle class="size-16 opacity-30" />
			{:else}
				<Icons.Playlist class="size-16 opacity-30" />
			{/if}
		{/snippet}
		{#snippet titleIcon()}
			{#if isDynamic}
				<Icons.Sparkle class="size-6 shrink-0" />
			{/if}
		{/snippet}
	</DetailHero>

	{#if isDynamic}
		<div class="flex flex-col gap-2">
			<p class="text-xs tracking-widest text-muted-foreground uppercase">Filters</p>
			<FilterBar entity="tracks" filter={dynamicFilter} onChange={onDynamicFilterChange}>
				{#snippet leading()}
					<SearchInput
						value={getTextSearch(dynamicFilter)}
						onChange={(q) => onDynamicFilterChange(setTextSearch(dynamicFilter, q))}
						placeholder="Search tracks…"
					/>
				{/snippet}
			</FilterBar>
		</div>
	{/if}

	<!-- Toolbar -->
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
		<Button variant="ghost" onclick={handlePin} class="gap-2">
			<Icons.Pin class="size-4" />
			Pin to home
		</Button>
		<DownloadPlaylistButton
			playlistId={data.playlist.id}
			name={data.playlist.name}
			tracks={tracks.map(asTrackResponse)}
		/>
	</div>

	<!-- Tracks table -->
	{#if tracks.length === 0}
		<p class="text-sm text-muted-foreground">No tracks in this playlist yet.</p>
	{:else if isDynamic}
		{@const tracksAsResponse = tracks.map(asTrackResponse)}
		<DataTable
			storageKey="playlist:tracks"
			data={tracksAsResponse}
			columns={tracksColumns.filter((col) => col.id !== 'trackNo')}
			onRowClick={(_row, index) =>
				player.playQueue(tracksAsResponse, index, { playlistId: data.playlist.id })}
			isRowPlaying={(row) => row.id === player.currentTrack?.id}
		>
			{#snippet rowContextMenu({ row, trigger })}
				<TrackRowContextMenu track={row} {trigger} />
			{/snippet}
			{#snippet mobileRow({ row })}
				<TrackMobileRow track={row} />
			{/snippet}
		</DataTable>
	{:else}
		<DataTable
			storageKey="playlist:manual-tracks"
			data={tracks}
			columns={playlistTrackColumns(data.playlist.id, () => invalidateAll())}
			onRowClick={(_row, index) =>
				player.playQueue(tracks.map(asTrackResponse), index, { playlistId: data.playlist.id })}
			isRowPlaying={(row) => row.id === player.currentTrack?.id}
			rowProps={(row) => ({
				[dragKey]: fromAction(draggable, () => ({
					container: row.playlistTrackId,
					dragData: row,
					handle: '.drag-handle',
				})),
				[dropKey]: fromAction(droppable, () => ({
					container: row.playlistTrackId,
					callbacks: { onDrop: handleDrop },
				})),
			})}
		>
			{#snippet rowContextMenu({ row, trigger })}
				<PlaylistTrackRowContextMenu
					playlistId={data.playlist.id}
					playlistTrackId={row.playlistTrackId}
					onRemoved={() => invalidateAll()}
					{trigger}
				/>
			{/snippet}
			{#snippet mobileRow({ row })}
				<TrackMobileRow track={asTrackResponse(row)}>
					{#snippet actions()}
						<PlaylistTrackActions
							playlistId={data.playlist.id}
							playlistTrackId={row.playlistTrackId}
							onRemoved={() => invalidateAll()}
						/>
					{/snippet}
				</TrackMobileRow>
			{/snippet}
		</DataTable>
	{/if}
</div>
