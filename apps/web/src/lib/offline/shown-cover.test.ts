import { afterEach, describe, expect, it, vi } from 'vitest';
import { mediaUrl } from '$lib/config';
import { MemoryOfflineStore } from './memory-offline-store';
import { ShownCover } from './shown-cover';

const blue = { key: 'album:blue', remoteUrl: '/api/covers/blue.jpg' };
const red = { key: 'album:red', remoteUrl: '/api/covers/red.jpg' };

async function storing(...keys: string[]): Promise<MemoryOfflineStore> {
	const store = new MemoryOfflineStore();
	for (const key of keys) await store.putCover({ key, blob: new Blob([key]) });
	return store;
}

function setup(store: MemoryOfflineStore) {
	const shown: (string | null)[] = [];
	const cover = new ShownCover(store, (url) => shown.push(url));
	return { cover, shown, last: () => shown.at(-1) ?? null };
}

describe('ShownCover', () => {
	const revoke = vi.spyOn(URL, 'revokeObjectURL');
	afterEach(() => revoke.mockClear());

	it('shows a stored cover locally and the next one remote', async () => {
		const { cover, last } = setup(await storing('album:blue'));

		await cover.show(blue);
		expect(last()).toMatch(/^blob:/);

		await cover.show(red);
		expect(last()).toBe(mediaUrl('/api/covers/red.jpg'));
	});

	it('revokes a local URL once another cover replaces it', async () => {
		const { cover, last } = setup(await storing('album:blue', 'album:red'));
		await cover.show(blue);
		const first = last();

		await cover.show(red);

		expect(revoke).toHaveBeenCalledWith(first);
		expect(revoke).not.toHaveBeenCalledWith(last());
	});

	it('revokes the local URL when cleared', async () => {
		const { cover, last } = setup(await storing('album:blue'));
		await cover.show(blue);
		const url = last();

		cover.clear();

		expect(revoke).toHaveBeenCalledWith(url);
		expect(last()).toBeNull();
	});

	it('revokes a cover that resolved after it was no longer wanted, and never shows it', async () => {
		const { cover, shown } = setup(await storing('album:blue'));

		const stale = cover.show(blue);
		cover.clear();
		await stale;

		expect(shown.filter((url) => url?.startsWith('blob:'))).toEqual([]);
		expect(revoke).toHaveBeenCalledTimes(1);
	});

	it('never revokes a remote URL', async () => {
		const { cover } = setup(new MemoryOfflineStore());
		await cover.show(blue);

		cover.clear();

		expect(revoke).not.toHaveBeenCalled();
	});
});
