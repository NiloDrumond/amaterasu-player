<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { Button } from '$lib/components/ui/button';
	import { tracksColumns } from '$lib/components/tracks/columns';
	import TrackMobileRow from '$lib/components/tracks/track-mobile-row.svelte';
	import { Icons } from '$lib/components/ui/icons';
	import DataTable from '$lib/components/ui/data-table/data-table.svelte';
	import { readGroup, SINGLES_ID, type OfflineGroup } from '$lib/offline/offline-library';
	import { getOfflineStorage } from '$lib/offline/offline-storage';
	import { getPlayer } from '$lib/player/player.svelte';
	import { getDownloads } from '$lib/state/downloads.svelte';
	import { usePageItem } from '$lib/state/page-heading.svelte';
	import { toast } from 'svelte-sonner';

	// No `load` on purpose, as on `/downloads`: this page reads the device and
	// never the server, so an outage has nothing to fail here.
	const player = getPlayer();
	const downloads = getDownloads();
	const { store } = getOfflineStorage();

	type Read =
		| { kind: 'loading' }
		| { kind: 'found'; group: OfflineGroup }
		| { kind: 'missing' }
		| { kind: 'unreadable' };

	let read = $state<Read>({ kind: 'loading' });

	let removing = $state(false);

	async function remove(id: string) {
		removing = true;
		try {
			await downloads.removeGroup(id);
			await goto('/downloads');
		} catch {
			// Nothing is orphaned by a partial removal, so pressing again finishes it.
			toast.error("Couldn't remove this download");
		} finally {
			removing = false;
		}
	}

	usePageItem(() => (read.kind === 'found' ? read.group.name : null));

	$effect(() => {
		const id = page.params.groupId ?? '';
		void downloads.changes;
		let superseded = false;
		readGroup(store, id).then(
			(group) => {
				if (!superseded) read = group ? { kind: 'found', group } : { kind: 'missing' };
			},
			() => {
				if (!superseded) read = { kind: 'unreadable' };
			},
		);
		return () => {
			superseded = true;
		};
	});
</script>

<div class="flex flex-col gap-3 p-4">
	{#if read.kind === 'unreadable'}
		<p class="text-sm text-muted-foreground">Downloads can't be read on this device.</p>
	{:else if read.kind === 'missing'}
		<p class="text-sm text-muted-foreground">This download isn't on the device.</p>
	{:else if read.kind === 'found'}
		{@const { name, tracks, origin } = read.group}
		{@const id = page.params.groupId ?? ''}
		<div class="flex items-center gap-2">
			<h1 class="hidden flex-1 tracking-widest uppercase md:block">{name}</h1>
			{#if id !== SINGLES_ID}
				<Button
					variant="ghost"
					class="ml-auto gap-2"
					disabled={removing}
					onclick={() => remove(id)}
				>
					<Icons.Close class="size-4" />
					Remove
				</Button>
			{/if}
		</div>
		{#if tracks.length === 0}
			<p class="text-sm text-muted-foreground">None of these tracks are on the device.</p>
		{:else}
			<DataTable
				storageKey="downloads:tracks"
				data={tracks}
				columns={tracksColumns}
				onRowClick={(_, index) => player.playQueue(tracks, index, origin)}
				isRowPlaying={(row) => row.id === player.currentTrack?.id}
			>
				{#snippet mobileRow({ row })}
					<TrackMobileRow track={row} />
				{/snippet}
			</DataTable>
		{/if}
	{/if}
</div>
