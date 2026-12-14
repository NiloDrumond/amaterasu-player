import { describe, expect, it } from 'vitest';
import type { TrackResponse } from '$lib/bindings/response/track/track-response';
import { MemoryBlobStore } from './blob-store';
import { MemoryOfflineStore } from './memory-offline-store';
import type { DownloadRecord } from './records';
import { reconcileOrphans } from './reconcile-orphans';

function record(trackId: string, overrides: Partial<DownloadRecord> = {}): DownloadRecord {
	return {
		trackId,
		status: 'done',
		profile: 'original',
		bytes: 5,
		blobKey: `track:${trackId}`,
		groupId: null,
		track: { id: trackId } as TrackResponse,
		...overrides,
	};
}

/** A blob store holding five bytes under each of `keys`. */
async function blobsWith(...keys: string[]): Promise<MemoryBlobStore> {
	const blobs = new MemoryBlobStore(async () => new Response(new Uint8Array(5)));
	const never = new AbortController().signal;
	for (const key of keys) await blobs.fetchInto(key, `/${key}`, never, () => {});
	return blobs;
}

describe('reconcileOrphans', () => {
	it('deletes blobs no record names, and keeps those a done record names', async () => {
		const store = new MemoryOfflineStore();
		await store.putDownload(record('a'));
		const blobs = await blobsWith('track:a', 'track:gone', 'track:killed');

		await reconcileOrphans(store, blobs);

		expect(await blobs.keys()).toEqual(['track:a']);
	});

	it('deletes a blob whose record is not done', async () => {
		const store = new MemoryOfflineStore();
		await store.putDownload(record('a', { status: 'error' }));
		const blobs = await blobsWith('track:a');

		await reconcileOrphans(store, blobs);

		expect(await blobs.keys()).toEqual([]);
	});

	it('leaves a done record whose bytes are missing alone', async () => {
		const store = new MemoryOfflineStore();
		await store.putDownload(record('a'));
		const blobs = await blobsWith();

		await reconcileOrphans(store, blobs);

		expect(await store.getDownload('a')).toEqual(record('a'));
	});

	it('changes nothing in empty stores', async () => {
		const store = new MemoryOfflineStore();
		const blobs = await blobsWith();

		await reconcileOrphans(store, blobs);

		expect(await blobs.keys()).toEqual([]);
		expect(await store.listDownloads()).toEqual([]);
	});
});
