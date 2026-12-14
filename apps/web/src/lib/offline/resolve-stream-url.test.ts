import { describe, expect, it } from 'vitest';
import type { TrackResponse } from '$lib/bindings/response/track/track-response';
import { mediaUrl } from '$lib/config';
import { MemoryBlobStore } from './blob-store';
import { MemoryOfflineStore } from './memory-offline-store';
import type { DownloadRecord } from './records';
import { resolveStreamUrl } from './resolve-stream-url';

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

function record(t: TrackResponse, overrides: Partial<DownloadRecord> = {}): DownloadRecord {
	return {
		trackId: t.id,
		status: 'done',
		profile: 'original',
		bytes: 10,
		blobKey: t.id,
		groupId: null,
		track: t,
		...overrides,
	};
}

/** A blob store whose fetch answers every URL with 10 bytes. */
function storing(): MemoryBlobStore {
	return new MemoryBlobStore(async () => new Response(new Uint8Array(10)));
}

const remote = (id: string) => mediaUrl(`/api/tracks/${id}/stream`);

describe('resolveStreamUrl', () => {
	it('resolves a downloaded track to its local object URL', async () => {
		const store = new MemoryOfflineStore();
		const blobs = storing();
		const t = track('a');
		await blobs.fetchInto('a', '/a', new AbortController().signal, () => {});
		await store.putDownload(record(t));

		const resolved = await resolveStreamUrl(t, store, blobs);

		expect(resolved.isLocal).toBe(true);
		expect(resolved.url).toMatch(/^blob:/);
		URL.revokeObjectURL(resolved.url);
	});

	it('resolves a track with no record to the remote stream URL', async () => {
		const resolved = await resolveStreamUrl(
			track('a'),
			new MemoryOfflineStore(),
			new MemoryBlobStore(),
		);

		expect(resolved).toEqual({ url: remote('a'), isLocal: false });
	});

	it('resolves a record in error state remote', async () => {
		const store = new MemoryOfflineStore();
		const t = track('a');
		await store.putDownload(record(t, { status: 'error', blobKey: null }));

		const resolved = await resolveStreamUrl(t, store, new MemoryBlobStore());

		expect(resolved).toEqual({ url: remote('a'), isLocal: false });
	});

	it('resolves a done record whose blob is missing remote', async () => {
		// The bytes can vanish under a record: the browser evicts the OPFS, or a
		// delete half-ran. Streaming is the repair, not an error.
		const store = new MemoryOfflineStore();
		const t = track('a');
		await store.putDownload(record(t));

		const resolved = await resolveStreamUrl(t, store, new MemoryBlobStore());

		expect(resolved).toEqual({ url: remote('a'), isLocal: false });
	});

	it('falls back to the remote URL when the store throws', async () => {
		// What node sees (no IndexedDB), and what a broken store looks like: a
		// player that cannot read the offline store streams instead of breaking.
		const store = {
			getDownload: async () => {
				throw new ReferenceError('indexedDB is not defined');
			},
		};

		const resolved = await resolveStreamUrl(track('a'), store, new MemoryBlobStore());

		expect(resolved).toEqual({ url: remote('a'), isLocal: false });
	});
});
