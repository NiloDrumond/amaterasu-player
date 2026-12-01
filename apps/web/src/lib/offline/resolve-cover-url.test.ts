import { describe, expect, it } from 'vitest';
import { mediaUrl } from '$lib/config';
import { MemoryOfflineStore } from './memory-offline-store';
import { resolveCoverUrl } from './resolve-cover-url';

const album = { id: 'x', title: 'Blue Train', coverUrl: '/api/covers/blue.jpg' };

describe('resolveCoverUrl', () => {
	it('resolves a stored cover to a local object URL', async () => {
		const store = new MemoryOfflineStore();
		await store.putCover({ key: 'album:x', blob: new Blob(['jpeg-bytes']) });

		const resolved = await resolveCoverUrl({ key: 'album:x', remoteUrl: album.coverUrl }, store);

		expect(resolved?.isLocal).toBe(true);
		expect(resolved?.url).toMatch(/^blob:/);
		URL.revokeObjectURL(resolved?.url ?? '');
	});

	it('resolves a cover not stored to the remote URL', async () => {
		const resolved = await resolveCoverUrl(
			{ key: 'album:x', remoteUrl: album.coverUrl },
			new MemoryOfflineStore(),
		);

		expect(resolved).toEqual({ url: mediaUrl('/api/covers/blue.jpg'), isLocal: false });
	});

	it('resolves null when nothing is stored and there is no remote URL', async () => {
		const resolved = await resolveCoverUrl(
			{ key: 'album:x', remoteUrl: null },
			new MemoryOfflineStore(),
		);

		expect(resolved).toBeNull();
	});

	it('falls back to the remote URL when the store throws', async () => {
		const store = {
			getCover: async () => {
				throw new ReferenceError('indexedDB is not defined');
			},
		};

		const resolved = await resolveCoverUrl({ key: 'album:x', remoteUrl: album.coverUrl }, store);

		expect(resolved).toEqual({ url: mediaUrl('/api/covers/blue.jpg'), isLocal: false });
	});
});
