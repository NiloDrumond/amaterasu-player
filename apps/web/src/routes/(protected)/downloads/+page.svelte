<script lang="ts">
	import DownloadRow from '$lib/components/offline/download-row.svelte';
	import {
		activeOutsideGroups,
		readLibrary,
		SINGLES_ID,
		type LibrarySummary,
	} from '$lib/offline/offline-library';
	import { getOfflineStorage } from '$lib/offline/offline-storage';
	import { getDownloads } from '$lib/state/downloads.svelte';
	import { formatBytes } from '$lib/utils/bytes';

	// No `load` on purpose: this page reads the device and never the server, so
	// an outage has nothing to fail here.
	const downloads = getDownloads();
	const { store } = getOfflineStorage();

	let library = $state<LibrarySummary | null>(null);
	let unreadable = $state(false);

	$effect(() => {
		void downloads.changes;
		let superseded = false;
		readLibrary(store).then(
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
	const singlesLabel = $derived(
		`${singleIds.length} ${singleIds.length === 1 ? 'track' : 'tracks'}`,
	);
</script>

<div class="flex flex-col gap-3 p-4">
	<h1 class="hidden tracking-widest uppercase md:block">Downloads</h1>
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
