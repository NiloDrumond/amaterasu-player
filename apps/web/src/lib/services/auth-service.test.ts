import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CurrentUserResponse } from '$lib/bindings/response/auth/current-user-response';
import { signOut } from './auth-service';
import { readCachedUser, writeCachedUser } from './offline-identity';

const user: CurrentUserResponse = {
	name: 'Nilo',
	email: 'nilo@example.com',
	role: 'user',
	preferences: { tableColumns: {}, volume: null },
};

describe('signOut', () => {
	beforeEach(() => {
		const store = new Map<string, string>();
		vi.stubGlobal('localStorage', {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => void store.set(k, v),
			removeItem: (k: string) => void store.delete(k),
		});
		writeCachedUser(user);
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('clears the cached profile', async () => {
		await signOut(async () => new Response(null, { status: 204 }));
		expect(readCachedUser()).toBeNull();
	});
	it('clears the cached profile when the request never reaches the server', async () => {
		await signOut(async () => {
			throw new TypeError('Failed to fetch');
		});
		expect(readCachedUser()).toBeNull();
	});
});
