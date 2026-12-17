<script lang="ts">
	import { Button } from '$lib/components/ui/button';
	import { Icons } from '$lib/components/ui/icons';
	import { getDownloads } from '$lib/state/downloads.svelte';
	import type { AlbumResponse } from '$lib/bindings/response/album/album-response';
	import type { TrackResponse } from '$lib/bindings/response/track/track-response';

	let { album, tracks }: { album: AlbumResponse; tracks: TrackResponse[] } = $props();

	const downloads = getDownloads();
	const status = $derived(downloads.statusOfAll(tracks.map((track) => track.id)));
	const doneCount = $derived(
		tracks.filter((track) => downloads.statusOf(track.id) === 'done').length,
	);

	function start() {
		downloads.enqueueAlbum(album.id, album.title, tracks, album.coverUrl);
	}
</script>

<!-- Per-track progress is on the rows below; this one only adds them up. Its
	busy and finished states are no wider than "Download", so starting one does
	not wrap the header and push the track table down. -->
<Button
	variant="ghost"
	onclick={start}
	disabled={status === 'downloading' || status === 'done'}
	class="gap-2"
>
	{#if status === 'done'}
		<Icons.Downloaded class="size-4 text-primary" />
		Saved
	{:else if status === 'downloading'}
		<Icons.Download class="size-4 animate-pulse" />
		<span class="sr-only">Downloading</span>
		<span class="tabular-nums">{doneCount}/{tracks.length}</span>
	{:else if status === 'error'}
		<Icons.Warning class="size-4 text-destructive" />
		Retry Download
	{:else}
		<Icons.Download class="size-4" />
		Download
	{/if}
</Button>
