import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CurrentUserResponse } from '$lib/bindings/response/auth/current-user-response';
import { classifyGuardResult, resolveSession, syncSession } from './auth-guard';
import { readCachedUser, writeCachedUser } from './offline-identity';

describe('classifyGuardResult', () => {
	it('treats 401 as a login redirect', () => {
		expect(classifyGuardResult(401)).toBe('login');
	});
	it('treats a null status as offline', () => {
		expect(classifyGuardResult(null)).toBe('offline');
	});
	it('treats 429 as an error, not a logout', () => {
		expect(classifyGuardResult(429)).toBe('error');
	});
	it('treats 500 as an error', () => {
		expect(classifyGuardResult(500)).toBe('error');
	});
	it('treats 200 as authenticated', () => {
		expect(classifyGuardResult(200)).toBe('authenticated');
	});
});

const server: CurrentUserResponse = {
	name: 'Server',
	email: 'server@example.com',
	role: 'user',
	preferences: { tableColumns: {}, volume: null },
};
const cached: CurrentUserResponse = { ...server, name: 'Cached' };

describe('resolveSession', () => {
	it('online and authenticated is fresh, and the server answer beats the cache', () => {
		expect(resolveSession(200, server, cached)).toEqual({
			kind: 'authenticated',
			user: server,
			stale: false,
		});
	});
	it('offline with a cached profile authenticates as stale', () => {
		expect(resolveSession(null, null, cached)).toEqual({
			kind: 'authenticated',
			user: cached,
			stale: true,
		});
	});
	it('offline with no cached profile stays offline', () => {
		expect(resolveSession(null, null, null)).toEqual({ kind: 'offline' });
	});
	it('a 401 resolves to login even with a cached profile', () => {
		expect(resolveSession(401, null, cached)).toEqual({ kind: 'login' });
	});
	it('a 500 resolves to error even with a cached profile', () => {
		expect(resolveSession(500, null, cached)).toEqual({ kind: 'error' });
	});
	it('a success with no user resolves to error', () => {
		expect(resolveSession(200, null, cached)).toEqual({ kind: 'error' });
	});
});

describe('syncSession', () => {
	beforeEach(() => {
		const store = new Map<string, string>();
		vi.stubGlobal('localStorage', {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => void store.set(k, v),
			removeItem: (k: string) => void store.delete(k),
		});
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('an online success refreshes the cached profile', () => {
		writeCachedUser(cached);
		expect(syncSession(200, server)).toEqual({ kind: 'authenticated', user: server, stale: false });
		expect(readCachedUser()).toEqual(server);
	});
	it('a 401 clears the cached profile', () => {
		writeCachedUser(cached);
		expect(syncSession(401, null)).toEqual({ kind: 'login' });
		expect(readCachedUser()).toBeNull();
	});
	it('a 500 resolves to error, cache untouched', () => {
		writeCachedUser(cached);
		expect(syncSession(500, null)).toEqual({ kind: 'error' });
		expect(readCachedUser()).toEqual(cached);
	});
	it('offline opens from the cache and leaves it in place', () => {
		writeCachedUser(cached);
		expect(syncSession(null, null)).toEqual({ kind: 'authenticated', user: cached, stale: true });
		expect(readCachedUser()).toEqual(cached);
	});
	it('offline with an empty cache stays offline', () => {
		expect(syncSession(null, null)).toEqual({ kind: 'offline' });
	});
});
