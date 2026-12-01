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
	import { getConnectivity } from '$lib/state/connectivity.svelte';
	import { getDownloads } from '$lib/state/downloads.svelte';
	import { rereadOnChange } from '$lib/state/reread-on-change.svelte';
	import { usePageItem } from '$lib/state/page-heading.svelte';
	import { toast } from 'svelte-sonner';

	// No `load` on purpose, as on `/downloads`: this page reads the device and
	// never the server, so an outage has nothing to fail here.
	const player = getPlayer();
	const downloads = getDownloads();
	const connectivity = getConnectivity();
	const { store } = getOfflineStorage();

	/** What the device holds for this page's group, as far as it has been read. */
	type GroupOnDevice =
		| { kind: 'loading' }
		| { kind: 'found'; group: OfflineGroup }
		| { kind: 'missing' }
		| { kind: 'unreadable' };

	let groupOnDevice = $state<GroupOnDevice>({ kind: 'loading' });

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

	let resuming = $state(false);
	/** The group whose album or playlist answered 404: it can only be removed. */
	let goneId = $state<string | null>(null);

	async function resume(id: string) {
		resuming = true;
		try {
			const outcome = await downloads.resumeGroup(id);
			if (outcome === 'gone') {
				goneId = id;
				toast.error("This is no longer on the server. What's downloaded still plays.");
			} else if (outcome === 'failed') {
				toast.error("Couldn't reach the server to resume");
			}
		} catch {
			toast.error("Couldn't resume this download");
		} finally {
			resuming = false;
		}
	}

	usePageItem(() => (groupOnDevice.kind === 'found' ? groupOnDevice.group.name : null));

	rereadOnChange(
		() => readGroup(store, page.params.groupId ?? ''),
		(group) => (groupOnDevice = group ? { kind: 'found', group } : { kind: 'missing' }),
		() => (groupOnDevice = { kind: 'unreadable' }),
	);
</script>

<div class="flex flex-col gap-3 p-4">
	{#if groupOnDevice.kind === 'unreadable'}
		<p class="text-sm text-muted-foreground">Downloads can't be read on this device.</p>
	{:else if groupOnDevice.kind === 'missing'}
		<p class="text-sm text-muted-foreground">This download isn't on the device.</p>
	{:else if groupOnDevice.kind === 'found'}
		{@const { name, tracks, total, origin } = groupOnDevice.group}
		{@const id = page.params.groupId ?? ''}
		<div class="flex items-center gap-2">
			<h1 class="hidden flex-1 tracking-widest uppercase md:block">{name}</h1>
			{#if id !== SINGLES_ID}
				<div class="ml-auto flex items-center gap-2">
					{#if tracks.length < total && goneId !== id}
						<!-- Disabled offline: a track never fetched has no snapshot to fetch it from. -->
						<Button
							variant="ghost"
							class="gap-2"
							disabled={resuming || !connectivity.online}
							title={connectivity.online ? undefined : 'Resuming needs the server'}
							onclick={() => resume(id)}
						>
							<Icons.Download class="size-4" />
							Resume
							<span class="text-muted-foreground tabular-nums">{tracks.length}/{total}</span>
						</Button>
					{/if}
					<Button variant="ghost" class="gap-2" disabled={removing} onclick={() => remove(id)}>
						<Icons.Close class="size-4" />
						Remove
					</Button>
				</div>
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
