import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CurrentUserResponse } from '$lib/bindings/response/auth/current-user-response';
import { clearCachedUser, readCachedUser, writeCachedUser } from './offline-identity';

const user: CurrentUserResponse = {
	name: 'Nilo',
	email: 'nilo@example.com',
	role: 'user',
	preferences: { tableColumns: {}, volume: 0.5 },
};

function storageWith(entries: Record<string, string> = {}) {
	const store = new Map(Object.entries(entries));
	return {
		getItem: (k: string) => store.get(k) ?? null,
		setItem: (k: string, v: string) => void store.set(k, v),
		removeItem: (k: string) => void store.delete(k),
		values: () => [...store.values()],
	};
}

describe('offline identity', () => {
	beforeEach(() => {
		vi.stubGlobal('localStorage', storageWith());
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('reads back what was written', () => {
		writeCachedUser(user);
		expect(readCachedUser()).toEqual(user);
	});
	it('reads null when nothing is cached', () => {
		expect(readCachedUser()).toBeNull();
	});
	it('reads null after a clear', () => {
		writeCachedUser(user);
		clearCachedUser();
		expect(readCachedUser()).toBeNull();
	});

	it('keeps a single entry across writes', () => {
		const storage = storageWith();
		vi.stubGlobal('localStorage', storage);
		writeCachedUser(user);
		writeCachedUser({ ...user, name: 'Other' });
		expect(storage.values()).toHaveLength(1);
		expect(readCachedUser()?.name).toBe('Other');
	});

	it.each([
		['invalid JSON', '{not json'],
		['a JSON null', 'null'],
		['a JSON scalar', '5'],
		['a profile with fields missing', '{"name":"Nilo"}'],
		['a profile with no preferences', '{"name":"a","email":"b","role":"user"}'],
		['a non-object preferences', '{"name":"a","email":"b","role":"user","preferences":1}'],
	])('reads %s as null', (_label, corrupt) => {
		const storage = storageWith();
		vi.stubGlobal('localStorage', storage);
		writeCachedUser(user);
		const key = 'amaterasu.cached-user';
		storage.setItem(key, corrupt);
		expect(readCachedUser()).toBeNull();
	});

	it('survives a storage that throws on every access', () => {
		const boom = () => {
			throw new DOMException('denied', 'SecurityError');
		};
		vi.stubGlobal('localStorage', { getItem: boom, setItem: boom, removeItem: boom });
		expect(readCachedUser()).toBeNull();
		expect(() => writeCachedUser(user)).not.toThrow();
		expect(() => clearCachedUser()).not.toThrow();
	});
});
