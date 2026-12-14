import { describe, expect, it } from 'vitest';
import { mediaUrl } from '$lib/config';
import { MemoryOfflineStore } from './memory-offline-store';
import { resolveArtworkUrl } from './resolve-artwork-url';

const source = { key: 'album:x', remoteUrl: '/api/covers/blue.jpg' };

describe('resolveArtworkUrl', () => {
	it('resolves a stored cover to a base64 data: URL of its bytes', async () => {
		const store = new MemoryOfflineStore();
		await store.putCover({ key: 'album:x', blob: new Blob(['jpeg'], { type: 'image/jpeg' }) });

		// "jpeg" in base64 is "anBlZw==".
		expect(await resolveArtworkUrl(source, store)).toBe('data:image/jpeg;base64,anBlZw==');
	});

	it('keeps the bytes of a large stored cover intact', async () => {
		const bytes = new Uint8Array(300_000).map((_, i) => i % 256);
		const store = new MemoryOfflineStore();
		await store.putCover({ key: 'album:x', blob: new Blob([bytes], { type: 'image/png' }) });

		const url = await resolveArtworkUrl(source, store);

		expect(url?.startsWith('data:image/png;base64,')).toBe(true);
		const decoded = Buffer.from((url ?? '').slice('data:image/png;base64,'.length), 'base64');
		expect(new Uint8Array(decoded)).toEqual(bytes);
	});

	it('labels a stored cover with no type as an image', async () => {
		const store = new MemoryOfflineStore();
		await store.putCover({ key: 'album:x', blob: new Blob(['jpeg']) });

		expect(await resolveArtworkUrl(source, store)).toBe('data:image/jpeg;base64,anBlZw==');
	});

	it("resolves a cover not stored to the server's URL", async () => {
		expect(await resolveArtworkUrl(source, new MemoryOfflineStore())).toBe(
			mediaUrl('/api/covers/blue.jpg'),
		);
	});

	it('resolves null when nothing is stored and there is no remote URL', async () => {
		expect(
			await resolveArtworkUrl({ key: 'album:x', remoteUrl: null }, new MemoryOfflineStore()),
		).toBeNull();
	});

	it("falls back to the server's URL when the store throws", async () => {
		const store = {
			getCover: async () => {
				throw new ReferenceError('indexedDB is not defined');
			},
		};

		expect(await resolveArtworkUrl(source, store)).toBe(mediaUrl('/api/covers/blue.jpg'));
	});
});
