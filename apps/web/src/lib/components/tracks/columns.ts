import type { TrackResponse } from '$lib/bindings/response/track/track-response';
import type { ColumnDef } from '@tanstack/table-core';
import TrackActions from './track-actions.svelte';
import TrackQuality from './track-quality.svelte';
import { renderComponent, renderSnippet } from '../ui/data-table';
import { Checkbox } from '../ui/checkbox';
import { cn } from 'tailwind-variants';
import AlbumCell from './album-cell.svelte';
import TrackTitleCell from './track-title-cell.svelte';
import TrackTagsCell from './track-tags-cell.svelte';
import { createRawSnippet } from 'svelte';
import { formatDate, formatMilliseconds } from '$lib/utils/date';
import { page } from '$app/state';

export const tracksColumns: ColumnDef<TrackResponse>[] = [
	{
		id: 'select',
		minSize: 50,
		size: 50,
		header: ({ table }) =>
			renderComponent(Checkbox, {
				checked: table.getIsAllPageRowsSelected(),
				indeterminate: table.getIsSomePageRowsSelected() && !table.getIsAllPageRowsSelected(),
				onCheckedChange: (value) => table.toggleAllPageRowsSelected(!!value),
				'aria-label': 'Select all',
			}),
		cell: ({ row }) =>
			renderComponent(Checkbox, {
				checked: row.getIsSelected(),
				onCheckedChange: (value) => row.toggleSelected(!!value),
				class: cn('mr-2'),
				'aria-label': 'Select row',
			}),
		enableSorting: false,
		enableHiding: false,
	},
	{ id: 'trackNo', accessorKey: 'trackNo', header: '#', size: 30, maxSize: 30 },
	{
		accessorKey: 'title',
		header: 'TITLE',
		enableHiding: false,
		meta: {
			mainColumn: true,
			class: cn('font-semibold'),
		},
		cell: ({ row }) => renderComponent(TrackTitleCell, { track: row.original }),
	},
	{
		id: 'album',
		header: 'ALBUM',
		size: 220,
		maxSize: 220,
		accessorFn: (row) => row.album?.title ?? '',
		cell: ({ row }) => {
			if (!row.original.album) return null;
			return renderComponent(AlbumCell, { album: row.original.album });
		},
	},
	{
		accessorKey: 'artist',
		header: 'ARTIST',
		size: 120,
		maxSize: 120,
		cell: ({ row }) => {
			if (!row.original.artist) return null;
			const anchorSnippet = createRawSnippet<[{ content: string; href: string }]>((getData) => {
				const { content, href } = getData();
				return {
					render: () => {
						return `<a href="${href}">${content}</a>`;
					},
				};
			});
			const base = page.url.pathname.startsWith('/admin') ? '/admin/artists' : '/artists';
			return renderSnippet(anchorSnippet, {
				content: row.original.artist.name,
				href: `${base}/${row.original.artist.id}`,
			});
		},
	},
	{
		id: 'tags',
		header: 'TAGS',
		size: 180,
		maxSize: 180,
		enableSorting: false,
		cell: ({ row }) => {
			return renderComponent(TrackTagsCell, { track: row.original });
		},
	},
	{
		id: 'quality',
		header: 'QUALITY',
		size: 90,
		maxSize: 90,
		enableSorting: false,
		cell: ({ row }) => {
			return renderComponent(TrackQuality, { track: row.original });
		},
	},
	{
		id: 'playCount',
		header: 'PLAYS',
		size: 60,
		maxSize: 60,
		accessorFn: (row) => Number(row.playCount),
		cell: ({ row }) => String(row.original.playCount),
	},
	{
		accessorKey: 'durationMs',
		header: 'TIME',
		size: 80,
		maxSize: 80,
		cell: ({ row }) => {
			return formatMilliseconds(row.original.durationMs);
		},
	},
	{
		id: 'addedAt',
		header: 'ADDED',
		size: 110,
		maxSize: 110,
		meta: {
			defaultHidden: true,
		},
		cell: ({ row }) => formatDate(row.original.createdAt),
	},
	{
		id: 'actions',
		// Three 32px buttons (favourite, download, menu) plus the cell's padding.
		// The cell clips overflow, so too narrow hides the favourite button.
		size: 120,
		maxSize: 120,
		enableHiding: false,
		enableSorting: false,
		meta: {
			class: cn('text-right pr-2'),
		},
		cell: ({ row }) => {
			return renderComponent(TrackActions, { track: row.original });
		},
	},
];
