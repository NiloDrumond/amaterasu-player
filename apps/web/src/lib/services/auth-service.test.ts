import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setApiBase } from '$lib/config';
import { makeUser, stubLocalStorage } from './auth-test-support';
import { getCurrentUser, signIn, signOut } from './auth-service';
import { readCachedUser, writeCachedUser } from './offline-identity';
import {
	heldSessionCredential,
	keepSessionCredential,
	resetSessionCredentialForTests,
} from './session-credential';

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

describe('session credential in cross-origin mode', () => {
	const SERVER = 'https://music.example.com';
	const credentials = { email: 'nilo@example.com', password: 'secret1' };

	beforeEach(() => {
		resetSessionCredentialForTests();
		setApiBase(SERVER);
	});
	afterEach(() => setApiBase(''));

	it('sign-in asks for the session id and keeps it', async () => {
		const fetch = vi.fn(respond(200, { sessionId: 's3ss10n' }));

		const result = await signIn(fetch, credentials);

		expect(result.error).toBeNull();
		const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe(`${SERVER}/api/auth/sign-in`);
		expect(JSON.parse(init.body as string)).toEqual({ ...credentials, client: 'app' });
		expect(await heldSessionCredential()).toBe('s3ss10n');
		// A reload reads it back.
		resetSessionCredentialForTests();
		expect(await heldSessionCredential()).toBe('s3ss10n');
	});

	it('a failed sign-in keeps nothing', async () => {
		const result = await signIn(respond(401, { error: 'Wrong email or password' }), credentials);

		expect(result.error).toBe('Wrong email or password');
		expect(await heldSessionCredential()).toBeNull();
	});

	it('sign-out sends the session to the Server, then clears it', async () => {
		await keepSessionCredential('s3ss10n');
		const fetch = vi.fn(respond(204));

		await signOut(fetch);

		const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
		expect(init.headers).toEqual({ Authorization: 'Bearer s3ss10n' });
		expect(await heldSessionCredential()).toBeNull();
	});

	it('sign-out clears it when the Server cannot be reached', async () => {
		await keepSessionCredential('s3ss10n');
		await signOut(unreachable);
		expect(await heldSessionCredential()).toBeNull();
	});

	it('a definite 401 from the current-user check clears it', async () => {
		await keepSessionCredential('s3ss10n');
		await getCurrentUser(respond(401, { error: 'Unauthorized' }));
		expect(await heldSessionCredential()).toBeNull();
	});

	it('an unreachable Server keeps it, so the offline guard can open Downloads', async () => {
		await keepSessionCredential('s3ss10n');
		await getCurrentUser(unreachable);
		expect(await heldSessionCredential()).toBe('s3ss10n');
	});

	it('a 500 from the current-user check keeps it', async () => {
		await keepSessionCredential('s3ss10n');
		await getCurrentUser(respond(500, { error: 'boom' }));
		expect(await heldSessionCredential()).toBe('s3ss10n');
	});
});

describe('sign-in with an empty API base', () => {
	beforeEach(() => resetSessionCredentialForTests());

	it('sends exactly what it sends today and keeps no credential', async () => {
		// The Server answers the browser's sign-in with a cookie and no body.
		const fetch = vi.fn(
			async () => new Response(null, { status: 200, headers: { 'content-length': '0' } }),
		);
		const credentials = { email: 'nilo@example.com', password: 'secret1' };

		const result = await signIn(fetch, credentials);

		expect(result.error).toBeNull();
		expect(fetch).toHaveBeenCalledWith('/api/auth/sign-in', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(credentials),
		});
		expect(await heldSessionCredential()).toBeNull();
	});
});
