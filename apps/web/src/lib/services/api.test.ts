import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setApiBase } from '$lib/config';
import { api } from './api';
import { stubLocalStorage } from './auth-test-support';
import {
	forgetSessionCredential,
	keepSessionCredential,
	localStorageCredentialStore,
	setCredentialStore,
} from './session-credential';

function makeFetch(status: number, body: unknown): typeof fetch {
	return vi.fn().mockResolvedValue({
		ok: status >= 200 && status < 300,
		status,
		statusText: status === 422 ? 'Unprocessable Entity' : 'Internal Server Error',
		json: () => Promise.resolve(body),
	}) as unknown as typeof fetch;
}

describe('api', () => {
	afterEach(() => setApiBase(''));

	it('returns data on ok response', async () => {
		const fetch = makeFetch(200, { id: '1', name: 'Test' });
		const result = await api<{ id: string; name: string }>(fetch, '/api/test');
		expect(result).toEqual({ data: { id: '1', name: 'Test' }, error: null, status: 200 });
	});

	it('returns error string on non-ok response with error field in body', async () => {
		const fetch = makeFetch(422, { error: 'missing field' });
		const result = await api(fetch, '/api/test');
		expect(result.data).toBeNull();
		expect(result.error).toBe('missing field');
		expect(result.status).toBe(422);
	});

	it('falls back to statusText when body has no error field', async () => {
		const fetch = makeFetch(500, {});
		const result = await api(fetch, '/api/test');
		expect(result.data).toBeNull();
		expect(result.error).toBe('Internal Server Error');
		expect(result.status).toBe(500);
	});

	// A captive portal or a misrouted proxy answers 200 with a page. The server
	// was reached, so this must not read as offline.
	it('reports a success body that is not JSON as a bad response, not an outage', async () => {
		const mockFetch = vi.fn().mockResolvedValue({
			ok: true,
			status: 200,
			headers: new Headers(),
			json: () => Promise.reject(new SyntaxError('Unexpected token <')),
		}) as unknown as typeof fetch;

		const result = await api(mockFetch, '/api/test');

		expect(result.data).toBeNull();
		expect(result.status).toBe(502);
		expect(result.error).toBeTruthy();
	});

	it('reports a connection lost while reading the body as an outage', async () => {
		const mockFetch = vi.fn().mockResolvedValue({
			ok: true,
			status: 200,
			headers: new Headers(),
			json: () => Promise.reject(new TypeError('network error')),
		}) as unknown as typeof fetch;

		const result = await api(mockFetch, '/api/test');

		expect(result).toEqual({ data: null, error: 'Network error', status: null });
	});

	it('serialises body as JSON and sets Content-Type header', async () => {
		const mockFetch = vi.fn().mockResolvedValue({
			ok: true,
			status: 200,
			json: () => Promise.resolve(null),
		}) as unknown as typeof fetch;

		await api(mockFetch, '/api/test', { method: 'POST', body: { name: 'hello' } });

		expect(mockFetch).toHaveBeenCalledWith('/api/test', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ name: 'hello' }),
		});
	});

	it('returns network error when fetch throws', async () => {
		const mockFetch = vi
			.fn()
			.mockRejectedValue(new Error('network down')) as unknown as typeof fetch;
		const result = await api(mockFetch, '/api/test');
		expect(result.data).toBeNull();
		expect(result.error).toBe('Network error');
		expect(result.status).toBeNull();
	});

	it('leaves the request URL alone when the base is empty', async () => {
		const mockFetch = vi.fn().mockResolvedValue({
			ok: true,
			status: 200,
			json: () => Promise.resolve(null),
		}) as unknown as typeof fetch;

		await api(mockFetch, '/api/test');

		expect(mockFetch).toHaveBeenCalledWith('/api/test', {});
	});

	it('prefixes the configured base onto the request URL', async () => {
		setApiBase('https://music.example.com');
		const mockFetch = vi.fn().mockResolvedValue({
			ok: true,
			status: 200,
			json: () => Promise.resolve(null),
		}) as unknown as typeof fetch;

		await api(mockFetch, '/api/test');

		expect(mockFetch).toHaveBeenCalledWith('https://music.example.com/api/test', {});
	});

	it('falls back to a status string when statusText is empty, as on HTTP/2', async () => {
		// HTTP/2 has no reason phrase, so statusText is ''. An empty error
		// string would read as success at every `if (error)` call site.
		const mockFetch = vi.fn().mockResolvedValue({
			ok: false,
			status: 429,
			statusText: '',
			json: () => Promise.reject(new Error('not json')),
		}) as unknown as typeof fetch;

		const result = await api(mockFetch, '/api/test');

		expect(result.error).toBe('HTTP 429');
		expect(result.status).toBe(429);
	});

	it('never returns an empty error string when the body has an empty error field', async () => {
		const mockFetch = vi.fn().mockResolvedValue({
			ok: false,
			status: 500,
			statusText: '',
			json: () => Promise.resolve({ error: '' }),
		}) as unknown as typeof fetch;

		const result = await api(mockFetch, '/api/test');

		expect(result.error).toBe('HTTP 500');
	});
});

describe('api bearer session', () => {
	const okFetch = () =>
		vi.fn().mockResolvedValue({
			ok: true,
			status: 200,
			json: () => Promise.resolve(null),
		}) as unknown as typeof fetch & ReturnType<typeof vi.fn>;

	beforeEach(() => {
		stubLocalStorage();
		setCredentialStore(localStorageCredentialStore);
	});
	afterEach(() => {
		setApiBase('');
		vi.unstubAllGlobals();
	});

	it('sends the held session as a bearer header to a Server on another origin', async () => {
		setApiBase('https://music.example.com');
		await keepSessionCredential('s3ss10n');
		const mockFetch = okFetch();

		await api(mockFetch, '/api/test', { method: 'POST', body: { a: 1 } });

		expect(mockFetch).toHaveBeenCalledWith('https://music.example.com/api/test', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Authorization: 'Bearer s3ss10n' },
			body: JSON.stringify({ a: 1 }),
		});
	});

	it('picks up a credential kept before a reload', async () => {
		setApiBase('https://music.example.com');
		await keepSessionCredential('s3ss10n');
		setCredentialStore(localStorageCredentialStore);
		const mockFetch = okFetch();

		await api(mockFetch, '/api/test');

		expect(mockFetch).toHaveBeenCalledWith('https://music.example.com/api/test', {
			headers: { Authorization: 'Bearer s3ss10n' },
		});
	});

	it('sends no header to a Server on another origin when no credential is held', async () => {
		setApiBase('https://music.example.com');
		await forgetSessionCredential();
		const mockFetch = okFetch();

		await api(mockFetch, '/api/test');

		expect(mockFetch).toHaveBeenCalledWith('https://music.example.com/api/test', {});
	});

	it('never sends a bearer header with an empty base, even if a credential is held', async () => {
		await keepSessionCredential('s3ss10n');
		const mockFetch = okFetch();

		await api(mockFetch, '/api/test', { method: 'POST', body: { a: 1 } });

		expect(mockFetch).toHaveBeenCalledWith('/api/test', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ a: 1 }),
		});
	});
});
