<script lang="ts">
	import DownloadRow from '$lib/components/offline/download-row.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import {
		activeOutsideGroups,
		readLibrary,
		SINGLES_ID,
		type LibraryRead,
	} from '$lib/offline/offline-library';
	import { getOfflineStorage } from '$lib/offline/offline-storage';
	import { getDownloads } from '$lib/state/downloads.svelte';
	import { formatBytes } from '$lib/utils/bytes';
	import { toast } from 'svelte-sonner';

	// No `load` on purpose: this page reads the device and never the server, so
	// an outage has nothing to fail here.
	const downloads = getDownloads();
	const { store, blobs } = getOfflineStorage();

	let library = $state<LibraryRead | null>(null);
	let unreadable = $state(false);

	$effect(() => {
		void downloads.changes;
		let superseded = false;
		readLibrary(store, blobs).then(
			(read) => {
				if (superseded) return;
				library = read;
				unreadable = false;
			},
			() => {
				if (!superseded) unreadable = true;
			},
		);
		return () => {
			superseded = true;
		};
	});

	const singleIds = $derived(
		library
			? [...library.singles.trackIds, ...activeOutsideGroups(library.groups, downloads.activeIds)]
			: [],
	);
	let confirming = $state(false);
	let clearing = $state(false);

	async function clearAll() {
		clearing = true;
		try {
			await downloads.clearAll();
			confirming = false;
		} catch {
			// Bytes go before records, so pressing again finishes what was left.
			toast.error("Couldn't clear downloads");
		} finally {
			clearing = false;
		}
	}

	const singlesLabel = $derived(
		`${singleIds.length} ${singleIds.length === 1 ? 'track' : 'tracks'}`,
	);
</script>

<div class="flex flex-col gap-3 p-4">
	<div class="flex items-center gap-2">
		<h1 class="hidden flex-1 tracking-widest uppercase md:block">Downloads</h1>
		{#if library && library.total > 0}
			<span class="ml-auto text-sm text-muted-foreground">{formatBytes(library.total)} used</span>
			<Button variant="ghost" onclick={() => (confirming = true)}>Clear all</Button>
		{/if}
	</div>
	{#if unreadable}
		<p class="text-sm text-muted-foreground">Downloads can't be read on this device.</p>
	{:else if library}
		{#if library.groups.length === 0 && singleIds.length === 0}
			<p class="text-sm text-muted-foreground">Nothing downloaded yet.</p>
		{:else}
			<div class="flex flex-col">
				{#each library.groups as group (group.id)}
					<DownloadRow
						name={group.name}
						href="/downloads/{group.id}"
						detail="{group.onDevice} of {group.total} · {formatBytes(group.bytes)}"
						progress={downloads.progressOfAll(group.trackIds)}
						cover={group.cover}
					/>
				{/each}
				{#if singleIds.length > 0}
					<DownloadRow
						name="Singles"
						href="/downloads/{SINGLES_ID}"
						detail="{singlesLabel} · {formatBytes(library.singles.bytes)}"
						progress={downloads.progressOfAll(singleIds)}
						cover={null}
					/>
				{/if}
			</div>
		{/if}
	{/if}
</div>

<Dialog.Root bind:open={confirming}>
	<Dialog.Content class="sm:max-w-sm">
		<Dialog.Header>
			<Dialog.Title>Clear all downloads?</Dialog.Title>
			<Dialog.Description>
				Removes every download from this device and stops any still running. Unsent plays and
				favourites stay.
			</Dialog.Description>
		</Dialog.Header>
		<Dialog.Footer>
			<Button variant="ghost" onclick={() => (confirming = false)}>Cancel</Button>
			<Button variant="destructive" disabled={clearing} onclick={clearAll}>
				{clearing ? 'Clearing…' : 'Clear all'}
			</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
