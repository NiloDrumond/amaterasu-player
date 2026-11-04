import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeUser, stubLocalStorage } from './auth-test-support';
import { getCurrentUser, signOut } from './auth-service';
import { readCachedUser, writeCachedUser } from './offline-identity';

const cached = makeUser({ name: 'Cached' });
const server = makeUser({ name: 'Server' });

const respond = (status: number, body?: unknown) => async () =>
	new Response(body === undefined ? null : JSON.stringify(body), { status });
const unreachable = async () => {
	throw new TypeError('Failed to fetch');
};

beforeEach(() => {
	stubLocalStorage();
	writeCachedUser(cached);
});
afterEach(() => {
	vi.unstubAllGlobals();
});

describe('getCurrentUser', () => {
	it('an online success refreshes the cached profile', async () => {
		await getCurrentUser(respond(200, server));
		expect(readCachedUser()).toEqual(server);
	});
	it('a 401 clears the cached profile', async () => {
		await getCurrentUser(respond(401, { error: 'nope' }));
		expect(readCachedUser()).toBeNull();
	});
	it('a 500 leaves the cached profile untouched', async () => {
		await getCurrentUser(respond(500, { error: 'boom' }));
		expect(readCachedUser()).toEqual(cached);
	});
	it('a network failure leaves the cached profile untouched', async () => {
		await getCurrentUser(unreachable);
		expect(readCachedUser()).toEqual(cached);
	});
});

describe('signOut', () => {
	it('clears the cached profile', async () => {
		await signOut(respond(204));
		expect(readCachedUser()).toBeNull();
	});
	it('clears the cached profile when the request never reaches the server', async () => {
		await signOut(unreachable);
		expect(readCachedUser()).toBeNull();
	});
});
