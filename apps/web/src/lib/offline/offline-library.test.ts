import { describe, expect, it } from 'vitest';
import type { TrackResponse } from '$lib/bindings/response/track/track-response';
import { MemoryBlobStore } from './blob-store';
import { MemoryOfflineStore } from './memory-offline-store';
import {
	activeOutsideGroups,
	readGroup,
	readLibrary,
	SINGLES_ID,
	summarizeLibrary,
} from './offline-library';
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

	it("covers a playlist group with its first track's album", () => {
		const onAlbum = (trackId: string, albumId: string) =>
			record(trackId, {
				track: {
					id: trackId,
					album: { id: albumId, title: albumId, coverUrl: `/api/covers/${albumId}.jpg` },
				} as TrackResponse,
			});

		const { groups } = summarizeLibrary(
			[group('playlist:2', 'Mix', ['gone', 'b', 'c'])],
			// `gone` was never fetched, so the first track on the device stands in.
			[onAlbum('c', 'z'), onAlbum('b', 'y')],
		);

		expect(groups[0].cover).toEqual({ key: 'album:y', remoteUrl: '/api/covers/y.jpg' });
	});

	it('covers a group from its stored cover with no track on the device', () => {
		const { groups } = summarizeLibrary(
			[{ ...group('album:1', 'Blue', ['a']), coverKey: 'album:1' }, group('album:2', 'Red', [])],
			[],
		);

		expect(groups.map((g) => g.cover)).toEqual([{ key: 'album:1', remoteUrl: null }, null]);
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

/** A stream of `size` zero bytes, for storing straight into a blob store. */
/** Stores `size` bytes under `key`, fetched from a URL that names the size. */
function storeBytes(blobs: MemoryBlobStore, key: string, size: number): Promise<number> {
	return blobs.fetchInto(key, String(size), new AbortController().signal, () => {});
}

/** A blob store whose fetch answers a URL with that many bytes. */
function sizedBlobs(): MemoryBlobStore {
	return new MemoryBlobStore(async (url) => new Response(new Uint8Array(Number(url))));
}

describe('readLibrary', () => {
	it('totals what the blob store holds, counting bytes that have no record', async () => {
		const store = new MemoryOfflineStore();
		const blobs = sizedBlobs();
		await store.putDownload(record('a', { bytes: 30 }));
		await storeBytes(blobs, 'track:a', 30);
		// Left by a download killed before its record was written.
		await storeBytes(blobs, 'track:orphan', 70);

		const { total } = await readLibrary(store, blobs);

		expect(total).toBe(100);
	});
});

describe('activeOutsideGroups', () => {
	it('keeps the running tracks no group lists', () => {
		const { groups } = summarizeLibrary([group('album:1', 'Blue', ['a'])], []);

		expect(activeOutsideGroups(groups, ['a', 'b'])).toEqual(['b']);
	});
});

async function storeWith(groups: DownloadGroupRecord[], records: DownloadRecord[]) {
	const store = new MemoryOfflineStore();
	for (const g of groups) await store.putGroup(g);
	for (const r of records) await store.putDownload(r);
	return store;
}

describe('readGroup', () => {
	it("lists a group's tracks on the device, in the group's order", async () => {
		const store = await storeWith(
			[group('album:1', 'Blue', ['c', 'a', 'x', 'b'])],
			[record('a'), record('b'), record('c'), record('x', { status: 'error' })],
		);

		const read = await readGroup(store, 'album:1');

		expect(read?.name).toBe('Blue');
		expect(read?.tracks.map((t) => t.id)).toEqual(['c', 'a', 'b']);
	});

	it('counts every track the group lists, so a partial group reads as partial', async () => {
		const store = await storeWith(
			[group('album:1', 'Blue', ['a', 'b', 'x']), group('album:2', 'Red', ['a'])],
			[record('a'), record('b')],
		);

		expect((await readGroup(store, 'album:1'))?.total).toBe(3);
		expect((await readGroup(store, 'album:2'))?.total).toBe(1);
	});

	it('resolves null for an id the store does not know', async () => {
		const store = await storeWith([group('album:1', 'Blue', ['a'])], [record('a')]);

		expect(await readGroup(store, 'album:2')).toBeNull();
	});

	it('lists the Singles under their own id', async () => {
		const store = await storeWith(
			[group('album:1', 'Blue', ['a'])],
			[record('a'), record('b'), record('c', { groupId: 'album:gone' }), record('d')],
		);

		const read = await readGroup(store, SINGLES_ID);

		expect(read?.name).toBe('Singles');
		expect(read?.tracks.map((t) => t.id)).toEqual(['b', 'd']);
	});

	it('lists the Singles even with nothing on the device', async () => {
		const read = await readGroup(new MemoryOfflineStore(), SINGLES_ID);

		expect(read?.tracks).toEqual([]);
	});

	it('never mistakes the Singles id for a group id', async () => {
		// Group ids are `album:{uuid}` or `playlist:{uuid}`; Singles has no prefix.
		expect(SINGLES_ID).not.toMatch(/^(album|playlist):/);
		const store = await storeWith(
			[
				group(`album:${SINGLES_ID}`, 'Shadow', ['a']),
				group(`playlist:${SINGLES_ID}`, 'Shadow', ['a']),
			],
			[record('a'), record('b')],
		);

		const read = await readGroup(store, SINGLES_ID);

		expect(read?.name).toBe('Singles');
		expect(read?.tracks.map((t) => t.id)).toEqual(['b']);
	});

	it('plays an album group with the album as its origin', async () => {
		const store = await storeWith([group('album:a1', 'Blue', ['a'])], [record('a')]);

		expect((await readGroup(store, 'album:a1'))?.origin).toEqual({ albumId: 'a1' });
	});

	it('plays a playlist group with the playlist as its origin', async () => {
		const store = await storeWith([group('playlist:p1', 'Mix', ['a'])], [record('a')]);

		expect((await readGroup(store, 'playlist:p1'))?.origin).toEqual({ playlistId: 'p1' });
	});

	it('plays the Singles with no origin', async () => {
		const read = await readGroup(await storeWith([], [record('a')]), SINGLES_ID);

		expect(read?.origin).toEqual({});
	});
});
