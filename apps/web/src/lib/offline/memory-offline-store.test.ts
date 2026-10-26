import { describe, expect, it } from 'vitest';
import type { TrackResponse } from '$lib/bindings/response/track/track-response';
import { MemoryOfflineStore } from './memory-offline-store';
import type { DownloadRecord } from './records';

function track(id: string): TrackResponse {
	return {
		id,
		title: `Track ${id}`,
		artist: null,
		album: null,
		trackNo: null,
		disc: null,
		durationMs: 1000,
		format: 'flac',
		codec: 'flac',
		bitrate: null,
		filePath: `/music/${id}.flac`,
		originalTitle: null,
		originalArtist: null,
		originalAlbum: null,
		playCount: 0n,
		tags: [],
		favorite: false,
		createdAt: '2026-01-01T00:00:00Z',
	};
}

function record(trackId: string, overrides: Partial<DownloadRecord> = {}): DownloadRecord {
	return {
		trackId,
		status: 'done',
		profile: 'original',
		bytes: 30,
		blobKey: `track:${trackId}`,
		groupId: null,
		track: track(trackId),
		...overrides,
	};
}

describe('MemoryOfflineStore', () => {
	it('round-trips a download by track id', async () => {
		const store = new MemoryOfflineStore();
		const stored = record('a');

		await store.putDownload(stored);

		expect(await store.getDownload('a')).toEqual(stored);
	});

	it('returns null for an unknown track id', async () => {
		const store = new MemoryOfflineStore();

		expect(await store.getDownload('missing')).toBeNull();
	});

	it('lists every stored download', async () => {
		const store = new MemoryOfflineStore();
		await store.putDownload(record('a'));
		await store.putDownload(record('b'));
		await store.putDownload(record('c'));

		const ids = (await store.listDownloads()).map((r) => r.trackId).sort();
		expect(ids).toEqual(['a', 'b', 'c']);
	});

	it('deletes only its own download', async () => {
		const store = new MemoryOfflineStore();
		await store.putDownload(record('a'));
		await store.putDownload(record('b'));

		await store.deleteDownload('a');

		expect(await store.getDownload('a')).toBeNull();
		expect(await store.getDownload('b')).not.toBeNull();
	});

	it('replaces a download put twice under the same id', async () => {
		const store = new MemoryOfflineStore();
		await store.putDownload(record('a', { status: 'downloading', blobKey: null }));
		await store.putDownload(record('a', { status: 'done' }));

		const all = await store.listDownloads();
		expect(all).toHaveLength(1);
		expect(all[0].status).toBe('done');
	});

	it('keeps a group’s member ids in order', async () => {
		const store = new MemoryOfflineStore();
		await store.putGroup({
			id: 'album:1',
			name: 'An Album',
			trackIds: ['c', 'a', 'b'],
			coverKey: null,
		});

		expect((await store.getGroup('album:1'))?.trackIds).toEqual(['c', 'a', 'b']);
		expect(await store.getGroup('album:2')).toBeNull();
	});

	it('round-trips a cover by key', async () => {
		const store = new MemoryOfflineStore();
		const blob = new Blob(['jpeg bytes']);

		await store.putCover({ key: 'album:1', blob });

		expect(await store.getCover('album:1')).toBe(blob);
		expect(await store.getCover('album:2')).toBeNull();
	});
});
