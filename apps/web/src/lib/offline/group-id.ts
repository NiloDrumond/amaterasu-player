/**
 * Download Group ids: `album:{uuid}` or `playlist:{uuid}`. Stored records are
 * keyed by these strings, so the format must not change.
 */

export function albumGroupId(albumId: string): string {
	return `album:${albumId}`;
}

export function playlistGroupId(playlistId: string): string {
	return `playlist:${playlistId}`;
}

/** What a group id names on the server. */
export type GroupSource =
	| { kind: 'album'; albumId: string }
	| { kind: 'playlist'; playlistId: string };

/** The album or playlist a group id names, or `null` for an id that is not a group's. */
export function parseGroupId(groupId: string): GroupSource | null {
	const [kind, id] = groupId.split(/:(.*)/s);
	if (!id) return null;
	if (kind === 'album') return { kind, albumId: id };
	if (kind === 'playlist') return { kind, playlistId: id };
	return null;
}
