<script lang="ts">
	import { invalidateAll, goto } from '$app/navigation';
	import { page } from '$app/state';
	import { albumsColumns } from '$lib/components/albums/columns.js';
	import DataTable from '$lib/components/ui/data-table/data-table.svelte';
	import AlbumMobileRow from '$lib/components/albums/album-mobile-row.svelte';
	import AlbumRowContextMenu from '$lib/components/albums/album-row-context-menu.svelte';
	import FilterBar from '$lib/components/filters/filter-bar.svelte';
	import SearchInput from '$lib/components/filters/search-input.svelte';
	import { getTextSearch, setTextSearch } from '$lib/utils/filter-url';
	import { updateCollectionFilter } from '$lib/services/album-collection-service';
	import { Icons } from '$lib/components/ui/icons';
	import { toast } from 'svelte-sonner';
	import type { FilterNode } from '$lib/bindings/filter/filter-node';
	import DetailHero from '$lib/components/detail-hero.svelte';
	import { usePageItem } from '$lib/state/page-heading.svelte';

	let { data } = $props();
	usePageItem(() => data.collection.name);

	// Writable derived: tracks the server filter; `onFilterChange` assigns
	// optimistically before the round-trip resolves.
	let filter: FilterNode | null = $derived(data.collection.filterDefinition);

	function onChangePage(newPage: number) {
		const url = new URL(page.url);
		url.searchParams.set('offset', (data.albums.limit * (newPage - 1)).toString());
		goto(url);
	}

	async function onFilterChange(next: FilterNode | null) {
		// A collection always has a filter; clearing it would invalidate the collection.
		if (!next) return;
		filter = next;
		const { error } = await updateCollectionFilter(fetch, data.collection.id, {
			filterDefinition: next,
		});
		if (error) {
			toast.error('Failed to update filter');
			return;
		}
		await invalidateAll();
	}
</script>

<div class="flex flex-col gap-6 p-4 md:p-6">
	<DetailHero
		eyebrow="Album Collection"
		title={data.collection.name}
		meta={`${String(data.albums.total)} albums`}
	>
		{#snippet art()}
			<Icons.Collection class="size-16 opacity-30" />
		{/snippet}
	</DetailHero>

	<div class="flex flex-col gap-2">
		<p class="text-xs tracking-widest text-muted-foreground uppercase">Filters</p>
		<div class="flex flex-row flex-wrap items-center gap-2">
			<SearchInput
				value={getTextSearch(filter)}
				onChange={(q) => onFilterChange(setTextSearch(filter, q))}
				placeholder="Search albums…"
			/>
			<FilterBar entity="albums" {filter} onChange={onFilterChange} />
		</div>
	</div>

	<DataTable
		storageKey="collection:albums"
		data={data.albums.data}
		columns={albumsColumns}
		pagination={{
			page: data.page,
			totalPages: Math.ceil(Number(data.albums.total) / data.albums.limit),
			onChangePage: onChangePage,
		}}
		onRowClick={(row) => goto(`/albums/${row.id}`)}
	>
		{#snippet rowContextMenu({ row, trigger })}
			<AlbumRowContextMenu id={row.id} {trigger} />
		{/snippet}
		{#snippet mobileRow({ row })}
			<AlbumMobileRow album={row} />
		{/snippet}
	</DataTable>
</div>
