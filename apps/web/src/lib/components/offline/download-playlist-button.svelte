<script lang="ts">
	import { Button } from '$lib/components/ui/button';
	import { Icons } from '$lib/components/ui/icons';
	import { getOfflineStorage } from '$lib/offline/offline-storage';
	import { getDownloads } from '$lib/state/downloads.svelte';
	import type { TrackResponse } from '$lib/bindings/response/track/track-response';
	import { toast } from 'svelte-sonner';

	let { playlistId, name, tracks }: { playlistId: string; name: string; tracks: TrackResponse[] } =
		$props();

	const downloads = getDownloads();
	const { store } = getOfflineStorage();

	const trackIds = $derived(tracks.map((track) => track.id));
	const status = $derived(downloads.statusOfAll(trackIds));
	const doneCount = $derived(trackIds.filter((id) => downloads.statusOf(id) === 'done').length);

	/** The group's saved `trackIds`, or `null` while the playlist has no group. */
	let saved = $state<string[] | null>(null);
	let pressing = $state(false);

	$effect(() => {
		const id = `playlist:${playlistId}`;
		void downloads.changes;
		let superseded = false;
		store.getGroup(id).then(
			(group) => {
				if (!superseded) saved = group?.trackIds ?? null;
			},
			() => {
				if (!superseded) saved = null;
			},
		);
		return () => {
			superseded = true;
		};
	});

	/** On the device as the playlist stands now: nothing to fetch and nothing left over. */
	const upToDate = $derived(
		status === 'done' &&
			saved !== null &&
			saved.length === trackIds.length &&
			saved.every((id, i) => id === trackIds[i]),
	);

	async function press() {
		pressing = true;
		try {
			const outcome = await downloads.downloadPlaylist(playlistId, name, tracks);
			if (outcome === 'gone') toast.error('This playlist is no longer on the server');
			else if (outcome === 'failed') toast.error("Couldn't reach the server to update");
		} catch {
			toast.error("Couldn't download this playlist");
		} finally {
			pressing = false;
		}
	}
</script>

<!-- Matches the album's control. Once the playlist is downloaded, pressing again
	updates the snapshot, so it stays enabled until the device matches the playlist. -->
<Button
	variant="ghost"
	onclick={press}
	disabled={pressing || status === 'downloading' || upToDate || tracks.length === 0}
	class="gap-2"
>
	{#if upToDate}
		<Icons.Downloaded class="size-4 text-primary" />
		Saved
	{:else if status === 'downloading'}
		<Icons.Download class="size-4 animate-pulse" />
		<span class="sr-only">Downloading</span>
		<span class="tabular-nums">{doneCount}/{tracks.length}</span>
	{:else if status === 'error'}
		<Icons.Warning class="size-4 text-destructive" />
		Retry Download
	{:else if saved !== null}
		<Icons.Download class="size-4" />
		Update
	{:else}
		<Icons.Download class="size-4" />
		Download
	{/if}
</Button>
