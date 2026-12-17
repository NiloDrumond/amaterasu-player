import { describe, expect, it } from 'vitest';
import { albumGroupId, parseGroupId, playlistGroupId } from './group-id';

describe('group ids', () => {
	it('keeps the stored format', () => {
		expect(albumGroupId('1')).toBe('album:1');
		expect(playlistGroupId('p')).toBe('playlist:p');
	});

	it('reads back the album or playlist an id names', () => {
		expect(parseGroupId('album:1')).toEqual({ kind: 'album', albumId: '1' });
		expect(parseGroupId('playlist:p')).toEqual({ kind: 'playlist', playlistId: 'p' });
	});

	it('reads an id that is not a group as null', () => {
		expect(parseGroupId('singles')).toBeNull();
		expect(parseGroupId('album:')).toBeNull();
		expect(parseGroupId('artist:1')).toBeNull();
	});
});
