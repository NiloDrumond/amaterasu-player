import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeUser, stubLocalStorage } from './auth-test-support';
import { clearCachedUser, readCachedUser, writeCachedUser } from './offline-identity';

const user = makeUser({ preferences: { tableColumns: {}, volume: 0.5 } });

describe('offline identity', () => {
	beforeEach(() => {
		stubLocalStorage();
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
		const storage = stubLocalStorage();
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
		[
			'a profile cached before it had an id',
			'{"name":"a","email":"b","role":"user","preferences":{}}',
		],
		['a non-object preferences', '{"name":"a","email":"b","role":"user","preferences":1}'],
	])('reads %s as null', (_label, corrupt) => {
		const storage = stubLocalStorage();
		storage.setItem('amaterasu.cached-user', corrupt);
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
