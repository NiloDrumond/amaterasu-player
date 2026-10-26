<script lang="ts">
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
	import type { TrackResponse } from '$lib/bindings/response/track/track-response';
	import { getPlayer } from '$lib/player/player.svelte';
	import { page } from '$app/state';
	import { getDownloads } from '$lib/state/downloads.svelte';

	let {
		track,
		onAddToPlaylist,
		onEditTags,
	}: {
		track: TrackResponse;
		onAddToPlaylist: () => void;
		onEditTags: () => void;
	} = $props();

	const player = getPlayer();
	const isAdmin = $derived(page.data.user?.role === 'admin');
	const downloads = getDownloads();
	const downloadStatus = $derived(downloads.statusOf(track.id));
</script>

<DropdownMenu.Group>
	<DropdownMenu.Label>Actions</DropdownMenu.Label>
	<DropdownMenu.Item onclick={() => player.playQueue([track], 0)}>Play</DropdownMenu.Item>
	<DropdownMenu.Item onclick={() => player.playNext([track])}>Play Next</DropdownMenu.Item>
	<DropdownMenu.Item onclick={() => player.playLater([track])}>Play Later</DropdownMenu.Item>
	{#if player.currentTrack?.id === track.id}
		<DropdownMenu.Item onclick={() => player.toggleStopAfterCurrent()}>
			{player.stopAfterCurrent ? 'Cancel stop after this track' : 'Stop after this track'}
		</DropdownMenu.Item>
	{/if}
	<DropdownMenu.Item onclick={onAddToPlaylist}>Add to Playlist</DropdownMenu.Item>
	<DropdownMenu.Item onclick={onEditTags}>Edit Tags</DropdownMenu.Item>
	{#if downloadStatus === 'done'}
		<DropdownMenu.Item onclick={() => downloads.remove(track.id)}>Remove Download</DropdownMenu.Item
		>
	{:else if downloadStatus === null || downloadStatus === 'error'}
		<DropdownMenu.Item onclick={() => downloads.enqueueTrack(track)}>Download</DropdownMenu.Item>
	{/if}
	{#if isAdmin}
		<DropdownMenu.Separator />
		<DropdownMenu.Item
			onclick={() => window.open(`/admin/tracks/${track.id}`, '_blank', 'noopener')}
		>
			Edit (admin)
		</DropdownMenu.Item>
	{/if}
</DropdownMenu.Group>
