import { describe, expect, it } from 'vitest';
import type { TrackResponse } from '$lib/bindings/response/track/track-response';
import { activeOutsideGroups, summarizeLibrary } from './offline-library';
import type { DownloadGroupRecord, DownloadRecord } from './records';

function record(trackId: string, overrides: Partial<DownloadRecord> = {}): DownloadRecord {
	return {
		trackId,
		status: 'done',
		profile: 'original',
		bytes: 100,
		blobKey: `track:${trackId}`,
		groupId: null,
		track: { id: trackId } as TrackResponse,
		...overrides,
	};
}

function group(id: string, name: string, trackIds: string[]): DownloadGroupRecord {
	return { id, name, trackIds, coverKey: null };
}

describe('summarizeLibrary', () => {
	it('counts a group as the listed tracks that are done, over the tracks it lists', () => {
		const { groups } = summarizeLibrary(
			[group('album:1', 'Blue', ['a', 'b', 'c', 'd'])],
			[record('a', { groupId: 'album:1' }), record('b', { groupId: 'album:1' })],
		);

		expect(groups[0]).toMatchObject({ id: 'album:1', name: 'Blue', onDevice: 2, total: 4 });
	});

	it('does not count a record that is not done', () => {
		const { groups } = summarizeLibrary(
			[group('album:1', 'Blue', ['a', 'b'])],
			[record('a'), record('b', { status: 'error' })],
		);

		expect(groups[0]).toMatchObject({ onDevice: 1, total: 2 });
	});

	it('sizes a group from the recorded bytes of its members on the device', () => {
		const { groups } = summarizeLibrary(
			[group('album:1', 'Blue', ['a', 'b', 'c'])],
			[record('a', { bytes: 300 }), record('b', { bytes: 50 }), record('z', { bytes: 9000 })],
		);

		expect(groups[0].bytes).toBe(350);
	});

	it('counts a track two groups share in both', () => {
		const { groups } = summarizeLibrary(
			[group('album:1', 'Blue', ['a']), group('playlist:2', 'Mix', ['a'])],
			[record('a', { bytes: 300, groupId: 'album:1' })],
		);

		expect(groups.map((g) => [g.onDevice, g.bytes])).toEqual([
			[1, 300],
			[1, 300],
		]);
	});

	it('makes a track with no groupId that no group lists a Single', () => {
		const { singles } = summarizeLibrary([], [record('a', { bytes: 300 }), record('b')]);

		expect(singles).toEqual({ trackIds: ['a', 'b'], bytes: 400 });
	});

	it('shows a track downloaded alone and then with an album under the album only', () => {
		const { groups, singles } = summarizeLibrary(
			[group('album:1', 'Blue', ['a', 'b'])],
			// `a` was on the device first, so its record keeps a null groupId.
			[record('a'), record('b', { groupId: 'album:1' })],
		);

		expect(groups[0].onDevice).toBe(2);
		expect(singles.trackIds).toEqual([]);
	});

	it('does not make a record naming a group a Single', () => {
		const { singles } = summarizeLibrary([], [record('a', { groupId: 'album:gone' })]);

		expect(singles.trackIds).toEqual([]);
	});

	it('does not make a record that is not done a Single', () => {
		const { singles } = summarizeLibrary([], [record('a', { status: 'error' })]);

		expect(singles).toEqual({ trackIds: [], bytes: 0 });
	});

	it('lists groups by name', () => {
		const { groups } = summarizeLibrary(
			[
				group('playlist:1', 'alpha', []),
				group('album:2', 'Zebra', []),
				group('album:3', 'Beta', []),
			],
			[],
		);

		expect(groups.map((g) => g.name)).toEqual(['alpha', 'Beta', 'Zebra']);
	});
});

describe('activeOutsideGroups', () => {
	it('keeps the running tracks no group lists', () => {
		const { groups } = summarizeLibrary([group('album:1', 'Blue', ['a'])], []);

		expect(activeOutsideGroups(groups, ['a', 'b'])).toEqual(['b']);
	});
});
