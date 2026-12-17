<script lang="ts" generics="TData, TValue">
	import {
		type ColumnDef,
		type ColumnFiltersState,
		getCoreRowModel,
		getFilteredRowModel,
		getPaginationRowModel,
		getSortedRowModel,
		type RowSelectionState,
		type SortingState,
		type VisibilityState,
	} from '@tanstack/table-core';
	import { createSvelteTable, FlexRender } from '$lib/components/ui/data-table/index.js';
	import * as Table from '$lib/components/ui/table/index.js';
	import Button from '../button/button.svelte';
	import { Icons } from '../icons';
	import { cn } from 'tailwind-variants';
	import type { Snippet } from 'svelte';
	import type { SortDir } from '$lib/bindings/request/common/sort-dir';
	import ColumnToggle from './column-toggle.svelte';
	import { getColumnVisibility, setColumnVisibility } from '$lib/state/user-preferences.svelte';
	import { IsMobile } from '$lib/hooks/is-mobile.svelte.js';

	type RowTrigger = Snippet<[{ props: Record<string, unknown> }]>;

	type ServerSort = {
		sort: string | null;
		dir: SortDir;
		onSortChange: (sort: string | null, dir: SortDir) => void;
	};

	type DataTableProps<TData, TValue> = {
		columns: ColumnDef<TData, TValue>[];
		data: TData[];
		pagination?: {
			page: number;
			totalPages: number;
			onChangePage: (page: number) => void;
		};
		serverSort?: ServerSort;
		onRowClick?: (row: TData, index: number) => void;
		rowContextMenu?: Snippet<[{ row: TData; trigger: RowTrigger }]>;
		rowSelection?: RowSelectionState;
		onSelectionChange?: (rows: TData[]) => void;
		storageKey?: string;
		isRowPlaying?: (row: TData) => boolean;
		groupBy?: (row: TData) => unknown;
		groupHeader?: Snippet<[unknown]>;
		/**
		 * Rendered instead of a table row below the mobile breakpoint. Screens
		 * that omit it keep the table at every width — which is how the admin
		 * screens opt out.
		 */
		mobileRow?: Snippet<[{ row: TData; index: number }]>;
		/**
		 * Extra attributes spread onto each row element — including Svelte
		 * attachments created with `createAttachmentKey()`, which is how a screen
		 * attaches behaviour this component knows nothing about (manual playlists
		 * use it for drag-to-reorder).
		 *
		 * Applied to both the table row and the mobile list item. An attachment
		 * that depends on an element the mobile row does not render — a drag
		 * handle, say — simply never activates there.
		 */
		rowProps?: (row: TData) => Record<string | symbol, unknown>;
	};

	let {
		data,
		columns,
		pagination,
		serverSort,
		onRowClick,
		rowContextMenu,
		rowSelection = $bindable<RowSelectionState>({}),
		onSelectionChange,
		storageKey,
		isRowPlaying,
		groupBy,
		groupHeader,
		mobileRow,
		rowProps,
	}: DataTableProps<TData, TValue> = $props();

	const isMobile = new IsMobile();
	// Only switch when a screen actually supplied a mobile rendering; screens
	// that pass no snippet (all admin tables) keep the table at every width.
	const useMobileList = $derived(isMobile.current && !!mobileRow);

	function handleRowClick(event: MouseEvent, row: TData, index: number) {
		if (!onRowClick) return;
		const target = event.target as HTMLElement | null;
		if (target?.closest('a, button, input, label, [role="checkbox"]')) return;
		onRowClick(row, index);
	}

	let columnFilters = $state<ColumnFiltersState>([]);
	// Columns flagged `defaultHidden` start collapsed; the user's stored preference
	// (set when they toggle a column) takes precedence over these defaults.
	function initialColumnVisibility(): VisibilityState {
		const defaults: VisibilityState = {};
		for (const col of columns) {
			if (col.meta?.defaultHidden && col.id) defaults[col.id] = false;
		}
		const stored = storageKey ? getColumnVisibility(storageKey) : {};
		return { ...defaults, ...stored };
	}
	let columnVisibility = $state<VisibilityState>(initialColumnVisibility());

	const sorting = $derived<SortingState>(
		serverSort?.sort ? [{ id: serverSort.sort, desc: serverSort.dir === 'desc' }] : [],
	);

	const table = createSvelteTable({
		get data() {
			return data;
		},
		get columns() {
			return columns;
		},
		defaultColumn: {
			size: 9999,
		},
		rowCount: 9999,
		get manualSorting() {
			return !!serverSort;
		},
		enableSortingRemoval: true,
		getCoreRowModel: getCoreRowModel(),
		getPaginationRowModel: getPaginationRowModel(),
		get getSortedRowModel() {
			return serverSort ? undefined : getSortedRowModel();
		},
		getFilteredRowModel: getFilteredRowModel(),
		onSortingChange: (updater) => {
			if (!serverSort) return;
			const next = typeof updater === 'function' ? updater(sorting) : updater;
			if (next.length === 0) {
				serverSort.onSortChange(null, 'asc');
			} else {
				const s = next[0];
				serverSort.onSortChange(s.id, s.desc ? 'desc' : 'asc');
			}
		},
		onColumnFiltersChange: (updater) => {
			if (typeof updater === 'function') {
				columnFilters = updater(columnFilters);
			} else {
				columnFilters = updater;
			}
		},
		onColumnVisibilityChange: (updater) => {
			if (typeof updater === 'function') {
				columnVisibility = updater(columnVisibility);
			} else {
				columnVisibility = updater;
			}
			if (storageKey) setColumnVisibility(storageKey, columnVisibility);
		},
		onRowSelectionChange: (updater) => {
			if (typeof updater === 'function') {
				rowSelection = updater(rowSelection);
			} else {
				rowSelection = updater;
			}
			if (onSelectionChange) {
				onSelectionChange(table.getSelectedRowModel().rows.map((r) => r.original));
			}
		},
		state: {
			pagination: {
				pageSize: 9999,
				pageIndex: 0,
			},
			get columnFilters() {
				return columnFilters;
			},
			get columnVisibility() {
				return columnVisibility;
			},
			get rowSelection() {
				return rowSelection;
			},
			get sorting() {
				return sorting;
			},
		},
	});

	const rows = $derived(table.getRowModel().rows);
	// Resolve each row's group key once so the template never calls groupBy directly.
	const groupKeys = $derived.by(() => {
		const fn = groupBy;
		return fn ? rows.map((r) => fn(r.original)) : null;
	});
	// Only show group separators when there is more than one distinct group.
	const showGroups = $derived(!!groupKeys && new Set(groupKeys).size > 1);
</script>

<!--
	The mobile list goes full-bleed: `-mx-4` cancels the page container's `p-4`,
	since the rows carry their own padding and paying for both leaves too much
	whitespace on a narrow screen. Rounded corners and side borders are dropped
	with it — they read as mistakes butted against the screen edge. Desktop and
	the admin tables keep the inset card, since `useMobileList` is false for both.
-->
<div class={cn('border', useMobileList ? '-mx-4 border-x-0' : 'rounded-md')}>
	{#if useMobileList}
		<ul class="divide-y">
			{#each rows as row (row.id)}
				{#snippet mobileTrigger({ props: triggerProps }: { props: Record<string, unknown> })}
					<li
						{...triggerProps}
						{...rowProps?.(row.original)}
						data-state={isRowPlaying?.(row.original) ? 'playing' : undefined}
						class={cn(
							'group/row data-[state=playing]:bg-accent/40',
							onRowClick && 'cursor-pointer',
						)}
						onclick={onRowClick
							? (e: MouseEvent) => handleRowClick(e, row.original, row.index)
							: undefined}
					>
						{#if mobileRow}
							{@render mobileRow({ row: row.original, index: row.index })}
						{/if}
					</li>
				{/snippet}
				{#if rowContextMenu}
					{@render rowContextMenu({ row: row.original, trigger: mobileTrigger })}
				{:else}
					{@render mobileTrigger({ props: {} })}
				{/if}
			{:else}
				<li class="p-6 text-center text-sm text-muted-foreground">No results.</li>
			{/each}
		</ul>
	{:else}
		<Table.Root class="table-fixed">
			<Table.Header>
				{#each table.getHeaderGroups() as headerGroup (headerGroup.id)}
					<Table.Row>
						{#each headerGroup.headers as header (header.id)}
							{@const isMain = header.column.columnDef.meta?.mainColumn}
							{@const maxSize = isMain ? undefined : header.column.columnDef.maxSize}
							{@const wrapStyle = maxSize ? `max-width: ${maxSize}px;` : undefined}
							<Table.Head
								colspan={header.colSpan}
								style={isMain
									? 'width: 100%;'
									: `width: ${header.getSize()}px;${maxSize ? ` max-width: ${maxSize}px;` : ''}`}
								class={header.column.columnDef.meta?.class}
							>
								{#if !header.isPlaceholder}
									{#if header.column.id === 'actions'}
										<ColumnToggle {table} />
									{:else if header.column.getCanSort()}
										{@const sorted = header.column.getIsSorted()}
										<button
											type="button"
											class="inline-flex cursor-pointer items-center gap-1 select-none hover:text-foreground"
											onclick={header.column.getToggleSortingHandler()}
										>
											{#if wrapStyle}
												<span
													class="overflow-hidden text-ellipsis whitespace-nowrap"
													style={wrapStyle}
												>
													<FlexRender
														content={header.column.columnDef.header}
														context={header.getContext()}
													/>
												</span>
											{:else}
												<FlexRender
													content={header.column.columnDef.header}
													context={header.getContext()}
												/>
											{/if}
											{#if sorted === 'asc'}
												<Icons.SortAsc class="size-3" />
											{:else if sorted === 'desc'}
												<Icons.SortDesc class="size-3" />
											{/if}
										</button>
									{:else if wrapStyle}
										<span
											class="block overflow-hidden text-ellipsis whitespace-nowrap"
											style={wrapStyle}
										>
											<FlexRender
												content={header.column.columnDef.header}
												context={header.getContext()}
											/>
										</span>
									{:else}
										<FlexRender
											content={header.column.columnDef.header}
											context={header.getContext()}
										/>
									{/if}
								{/if}
							</Table.Head>
						{/each}
					</Table.Row>
				{/each}
			</Table.Header>
			<Table.Body>
				{#each rows as row, i (row.id)}
					{#if showGroups && groupHeader && groupKeys}
						{@const group = groupKeys[i]}
						{#if i === 0 || group !== groupKeys[i - 1]}
							<Table.Row class="hover:bg-transparent">
								<Table.Cell
									colspan={row.getVisibleCells().length}
									class="bg-muted/40 py-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase"
								>
									{@render groupHeader(group)}
								</Table.Cell>
							</Table.Row>
						{/if}
					{/if}
					{#snippet rowTrigger({ props: triggerProps }: { props: Record<string, unknown> })}
						<Table.Row
							{...triggerProps}
							{...rowProps?.(row.original)}
							data-state={isRowPlaying?.(row.original)
								? 'playing'
								: row.getIsSelected()
									? 'selected'
									: undefined}
							class={onRowClick ? 'cursor-pointer' : undefined}
							onclick={onRowClick
								? (e: MouseEvent) => handleRowClick(e, row.original, row.index)
								: undefined}
						>
							{#each row.getVisibleCells() as cell (cell.id)}
								{@const cellMax = cell.column.columnDef.meta?.mainColumn
									? undefined
									: cell.column.columnDef.maxSize}
								{@const isMainCell = cell.column.columnDef.meta?.mainColumn}
								<Table.Cell
									class={cell.column.columnDef.meta?.class}
									style={cellMax ? `max-width: ${cellMax}px;` : undefined}
								>
									{#if cellMax}
										<div
											class="overflow-hidden text-ellipsis whitespace-nowrap"
											style={`max-width: ${cellMax}px;`}
										>
											<FlexRender
												content={cell.column.columnDef.cell}
												context={cell.getContext()}
											/>
										</div>
									{:else if isMainCell}
										<div
											class="overflow-hidden text-ellipsis whitespace-nowrap group-data-[state=playing]/row:font-medium group-data-[state=playing]/row:text-primary"
										>
											<FlexRender
												content={cell.column.columnDef.cell}
												context={cell.getContext()}
											/>
										</div>
									{:else}
										<FlexRender content={cell.column.columnDef.cell} context={cell.getContext()} />
									{/if}
								</Table.Cell>
							{/each}
						</Table.Row>
					{/snippet}
					{#if rowContextMenu}
						{@render rowContextMenu({ row: row.original, trigger: rowTrigger })}
					{:else}
						{@render rowTrigger({ props: {} })}
					{/if}
				{:else}
					<Table.Row>
						<Table.Cell colspan={columns.length} class="h-24 text-center">No results.</Table.Cell>
					</Table.Row>
				{/each}
			</Table.Body>
		</Table.Root>
	{/if}
	{#if pagination}
		<div class={cn('flex flex-row items-center justify-center gap-2 border-t font-medium')}>
			<Button
				variant="ghost"
				disabled={pagination.page - 1 <= 0}
				onclick={() => pagination.onChangePage(pagination.page - 1)}
			>
				<Icons.GoLeft />
			</Button>
			{#if pagination.page - 1 > 1}
				<Button variant="ghost" onclick={() => pagination.onChangePage(pagination.page - 2)}>
					{pagination.page - 2}
				</Button>
			{/if}
			{#if pagination.page > 1}
				<Button variant="ghost" onclick={() => pagination.onChangePage(pagination.page - 1)}>
					{pagination.page - 1}
				</Button>
			{/if}
			<div>
				<Button variant="ghost" disabled>
					{pagination.page}
				</Button>
			</div>
			{#if pagination.page < pagination.totalPages}
				<Button variant="ghost" onclick={() => pagination.onChangePage(pagination.page + 1)}>
					{pagination.page + 1}
				</Button>
			{/if}
			{#if pagination.page + 1 < pagination.totalPages}
				<Button variant="ghost" onclick={() => pagination.onChangePage(pagination.page + 2)}>
					{pagination.page + 2}
				</Button>
			{/if}
			{#if pagination.page + 2 < pagination.totalPages}
				<Button variant="ghost" onclick={() => pagination.onChangePage(pagination.page + 3)}>
					{pagination.page + 3}
				</Button>
			{/if}
			<Button
				variant="ghost"
				disabled={pagination.page + 1 > pagination.totalPages}
				onclick={() => pagination.onChangePage(pagination.page + 1)}
			>
				<Icons.GoRight />
			</Button>
		</div>
	{/if}
</div>
