import { describe, expect, it, vi } from 'vitest';
import { requestPersistentStorage } from './storage-persistence';

function fakeStorage(persisted: boolean, grant: boolean) {
	return {
		persisted: vi.fn(async () => persisted),
		persist: vi.fn(async () => grant),
	};
}

describe('requestPersistentStorage', () => {
	it('returns false when the Storage API is missing', async () => {
		await expect(requestPersistentStorage(undefined)).resolves.toBe(false);
	});

	it('returns true without asking when already persisted', async () => {
		const storage = fakeStorage(true, false);
		await expect(requestPersistentStorage(storage)).resolves.toBe(true);
		expect(storage.persist).not.toHaveBeenCalled();
	});

	it('requests persistence when not yet granted', async () => {
		const storage = fakeStorage(false, true);
		await expect(requestPersistentStorage(storage)).resolves.toBe(true);
		expect(storage.persist).toHaveBeenCalledTimes(1);
	});

	it('resolves false rather than rejecting when persisted() rejects', async () => {
		const storage = {
			persisted: vi.fn(async () => {
				throw new Error('denied');
			}),
			persist: vi.fn(async () => true),
		};
		await expect(requestPersistentStorage(storage)).resolves.toBe(false);
	});

	it('resolves false rather than rejecting when persist() rejects', async () => {
		const storage = {
			persisted: vi.fn(async () => false),
			persist: vi.fn(async () => {
				throw new Error('denied');
			}),
		};
		await expect(requestPersistentStorage(storage)).resolves.toBe(false);
	});

	it('returns false when the request is refused', async () => {
		const storage = fakeStorage(false, false);
		await expect(requestPersistentStorage(storage)).resolves.toBe(false);
		expect(storage.persist).toHaveBeenCalledTimes(1);
	});
});
