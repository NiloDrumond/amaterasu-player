import type { PlaylistTrackResponse } from '$lib/bindings/response/playlist/playlist-track-response';
import type { ColumnDef } from '@tanstack/table-core';
import { createRawSnippet } from 'svelte';
import { cn } from 'tailwind-variants';
import { renderComponent, renderSnippet } from '../ui/data-table';
import AlbumCell from '../tracks/album-cell.svelte';
import TrackTitleCell from '../tracks/track-title-cell.svelte';
import DragHandleCell from './drag-handle-cell.svelte';
import PlaylistTrackActions from './playlist-track-actions.svelte';
import { formatMilliseconds } from '$lib/utils/date';

/**
 * Columns for a manual playlist's track list.
 *
 * Deliberately not derived from `tracksColumns`, for three reasons that all
 * differ rather than overlap:
 *
 * - the row type is `PlaylistTrackResponse`, which carries the membership
 *   fields the actions column needs;
 * - sorting is off throughout, because the list has a user-defined order that
 *   drag-to-reorder owns — a sorted view would make dragging meaningless, and
 *   `DataTable` gates its sort controls on `getCanSort()`, so disabling it here
 *   is what hides them;
 * - the actions column removes the track from this playlist rather than acting
 *   on the track globally.
 *
 * The cell components themselves are shared with the tracks table, so the two
 * lists stay visually identical without sharing a definition that would have to
 * be bent to fit both.
 */
export function playlistTrackColumns(
	playlistId: string,
	onRemoved: () => void,
): ColumnDef<PlaylistTrackResponse>[] {
	return [
		{
			id: 'drag',
			header: '',
			size: 40,
			maxSize: 40,
			enableHiding: false,
			enableSorting: false,
			cell: () => renderComponent(DragHandleCell, {}),
		},
		{
			accessorKey: 'title',
			header: 'TITLE',
			enableHiding: false,
			enableSorting: false,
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
			enableSorting: false,
			cell: ({ row }) => {
				if (!row.original.album) return null;
				return renderComponent(AlbumCell, { album: row.original.album });
			},
		},
		{
			id: 'artist',
			header: 'ARTIST',
			size: 120,
			maxSize: 120,
			enableSorting: false,
			cell: ({ row }) => {
				if (!row.original.artist) return null;
				const anchorSnippet = createRawSnippet<[{ content: string; href: string }]>((getData) => {
					const { content, href } = getData();
					return {
						render: () => `<a href="${href}">${content}</a>`,
					};
				});
				return renderSnippet(anchorSnippet, {
					content: row.original.artist.name,
					href: `/artists/${row.original.artist.id}`,
				});
			},
		},
		{
			id: 'durationMs',
			header: 'TIME',
			size: 80,
			maxSize: 80,
			enableSorting: false,
			cell: ({ row }) => formatMilliseconds(row.original.durationMs),
		},
		{
			id: 'actions',
			size: 80,
			maxSize: 80,
			enableHiding: false,
			enableSorting: false,
			meta: {
				class: cn('text-right pr-2'),
			},
			cell: ({ row }) =>
				renderComponent(PlaylistTrackActions, {
					playlistId,
					playlistTrackId: row.original.playlistTrackId,
					onRemoved,
				}),
		},
	];
}
