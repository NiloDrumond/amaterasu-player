import { describe, expect, it, vi } from 'vitest';
import type { TrackResponse } from '$lib/bindings/response/track/track-response';
import { MemoryBlobStore } from '$lib/offline/blob-store';
import { MemoryOfflineStore } from '$lib/offline/memory-offline-store';
import { Downloads, type DownloadDeps } from './downloads.svelte';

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

/** A 200 response whose body arrives as `chunks` chunks of 10 bytes. */
function audio(chunks = 3): Response {
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			for (let i = 0; i < chunks; i++) controller.enqueue(new Uint8Array(10));
			controller.close();
		},
	});
	return new Response(body, { headers: { 'Content-Length': String(chunks * 10) } });
}

function setup(overrides: Partial<DownloadDeps> = {}) {
	const deps = {
		store: new MemoryOfflineStore(),
		blobs: new MemoryBlobStore(),
		fetch: vi.fn<typeof fetch>(async () => audio()),
		requestPersistence: vi.fn(async () => true),
		...overrides,
	};
	return { deps, downloads: new Downloads(deps) };
}

describe('Downloads', () => {
	it('ends a track done, with full progress and a stored record', async () => {
		const { deps, downloads } = setup();

		downloads.enqueueTrack(track('a'));

		await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
		expect(downloads.progress['a']).toBe(1);
		const record = await deps.store.getDownload('a');
		expect(record).toMatchObject({ status: 'done', profile: 'original', bytes: 30 });
		expect(record?.track.id).toBe('a');
		expect(await deps.blobs.has(record?.blobKey ?? '')).toBe(true);
		expect(deps.fetch).toHaveBeenCalledWith('/api/tracks/a/download?profile=original');
	});

	it('requests persistence once, before the first byte', async () => {
		const calls: string[] = [];
		const { downloads } = setup({
			requestPersistence: vi.fn(async () => {
				calls.push('persist');
				return true;
			}),
			fetch: vi.fn<typeof fetch>(async () => {
				calls.push('fetch');
				return audio();
			}),
		});

		downloads.enqueueTrack(track('a'));
		await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
		downloads.enqueueTrack(track('b'));
		await vi.waitFor(() => expect(downloads.statusOf('b')).toBe('done'));

		expect(calls).toEqual(['persist', 'fetch', 'fetch']);
	});

	it('leaves a track re-downloadable when its blob write fails', async () => {
		const blobs = new MemoryBlobStore();
		const put = vi
			.spyOn(blobs, 'put')
			.mockRejectedValueOnce(new Error('quota exceeded'))
			.mockImplementation(MemoryBlobStore.prototype.put);
		const { deps, downloads } = setup({ blobs });

		downloads.enqueueTrack(track('a'));
		await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('error'));

		// Never `done`: a record claiming bytes that are not there would list the
		// track as available and play silence.
		const failed = await deps.store.getDownload('a');
		expect(failed).toMatchObject({ status: 'error', blobKey: null });

		downloads.enqueueTrack(track('a'));
		await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
		expect(put).toHaveBeenCalledTimes(2);
		expect((await deps.store.getDownload('a'))?.status).toBe('done');
	});

	it('does not fetch a done track again when it is re-enqueued', async () => {
		const { deps, downloads } = setup();
		downloads.enqueueTrack(track('a'));
		await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));

		downloads.enqueueTrack(track('a'));
		await Promise.resolve();

		expect(downloads.statusOf('a')).toBe('done');
		expect(deps.fetch).toHaveBeenCalledTimes(1);
	});

	it('reads a track an earlier session downloaded as done', async () => {
		const first = setup();
		first.downloads.enqueueTrack(track('a'));
		await vi.waitFor(() => expect(first.downloads.statusOf('a')).toBe('done'));

		// A fresh queue over the same stores, as after a reload.
		const later = new Downloads(first.deps);

		await vi.waitFor(() => expect(later.statusOf('a')).toBe('done'));
	});

	it('does not fetch a track an earlier session downloaded, even before it has loaded', async () => {
		const first = setup();
		first.downloads.enqueueTrack(track('a'));
		await vi.waitFor(() => expect(first.downloads.statusOf('a')).toBe('done'));

		const fetchAgain = vi.fn<typeof fetch>(async () => audio());
		const later = new Downloads({ ...first.deps, fetch: fetchAgain });
		// Enqueued straight away, before the queue has read the store.
		later.enqueueTrack(track('a'));

		await vi.waitFor(() => expect(later.statusOf('a')).toBe('done'));
		expect(fetchAgain).not.toHaveBeenCalled();
	});

	it('removes both the record and the blob', async () => {
		const { deps, downloads } = setup();
		downloads.enqueueTrack(track('a'));
		await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
		const blobKey = (await deps.store.getDownload('a'))?.blobKey ?? '';
		expect(await deps.blobs.has(blobKey)).toBe(true);

		await downloads.remove('a');

		expect(await deps.store.getDownload('a')).toBeNull();
		expect(await deps.blobs.has(blobKey)).toBe(false);
		expect(downloads.statusOf('a')).toBeNull();
	});
});
