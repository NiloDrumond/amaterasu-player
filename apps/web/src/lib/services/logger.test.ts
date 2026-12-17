import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setApiBase } from '$lib/config';
import { initClientLogging, logger, scrubMediaTokens } from './logger';
import { setCredentialStore, type CredentialStore } from './session-credential';

vi.mock('$app/environment', () => ({ browser: true }));

function memoryStore(sessionId: string | null): CredentialStore {
	return {
		load: async () => sessionId,
		save: async () => {},
		clear: async () => {},
	};
}

describe('sending the batch', () => {
	let fetchMock: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		vi.useFakeTimers();
		fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
		vi.stubGlobal('fetch', fetchMock);
		vi.stubGlobal('location', { href: 'https://localhost/library' });
	});

	afterEach(() => {
		setApiBase('');
		setCredentialStore(memoryStore(null));
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it("posts to the Server's address with the bearer header in cross-origin mode", async () => {
		setApiBase('https://music.example.com');
		setCredentialStore(memoryStore('session-123'));

		logger.error('Playback failed');
		await vi.advanceTimersByTimeAsync(5000);

		expect(fetchMock).toHaveBeenCalledOnce();
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe('https://music.example.com/api/client-logs');
		expect(init.headers).toMatchObject({
			'Content-Type': 'application/json',
			Authorization: 'Bearer session-123',
		});
		expect(JSON.parse(init.body).entries[0].message).toBe('Playback failed');
	});

	it('posts to the same-origin path without a bearer header when the base is empty', async () => {
		setCredentialStore(memoryStore('session-123'));

		logger.error('Playback failed');
		await vi.advanceTimersByTimeAsync(5000);

		expect(fetchMock).toHaveBeenCalledOnce();
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe('/api/client-logs');
		expect(init.headers).not.toHaveProperty('Authorization');
	});
});

// The listeners `initClientLogging` registers outlive a test, so every test
// shares one window and document.
const windowTarget = new EventTarget();
const documentTarget = Object.assign(new EventTarget(), { visibilityState: 'visible' });

describe('the unload flush', () => {
	let fetchMock: ReturnType<typeof vi.fn>;
	let sendBeacon: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
		sendBeacon = vi.fn().mockReturnValue(true);
		vi.stubGlobal('fetch', fetchMock);
		vi.stubGlobal('location', { href: 'https://localhost/library' });
		vi.stubGlobal('window', windowTarget);
		vi.stubGlobal('document', documentTarget);
		vi.stubGlobal('navigator', { sendBeacon });
		initClientLogging();
	});

	afterEach(() => {
		setApiBase('');
		setCredentialStore(memoryStore(null));
		vi.unstubAllGlobals();
	});

	// `sendBeacon` cannot carry a header, and a cross-site cookie is never
	// sent, so the Server would see the batch as anonymous.
	it("sends with the bearer header to the Server's address in cross-origin mode", async () => {
		setApiBase('https://music.example.com');
		setCredentialStore(memoryStore('session-123'));

		logger.error('Closing mid-track');
		windowTarget.dispatchEvent(new Event('pagehide'));
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());

		expect(sendBeacon).not.toHaveBeenCalled();
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe('https://music.example.com/api/client-logs');
		expect(init.keepalive).toBe(true);
		expect(init.headers).toMatchObject({ Authorization: 'Bearer session-123' });
		expect(JSON.parse(init.body).entries[0].message).toBe('Closing mid-track');
	});

	it('beacons to the same-origin path when the base is empty', () => {
		logger.error('Closing mid-track');
		windowTarget.dispatchEvent(new Event('pagehide'));

		expect(sendBeacon).toHaveBeenCalledOnce();
		expect(sendBeacon.mock.calls[0][0]).toBe('/api/client-logs');
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe('scrubMediaTokens', () => {
	it('replaces a media token in a URL', () => {
		expect(scrubMediaTokens('https://m.example.com/api/tracks/a/stream?token=abc.123.X-y_z')).toBe(
			'https://m.example.com/api/tracks/a/stream?token=REDACTED',
		);
	});

	it('replaces it beside other query parameters, keeping them', () => {
		expect(scrubMediaTokens('/api/tracks/a/download?profile=original&token=abc&x=1')).toBe(
			'/api/tracks/a/download?profile=original&token=REDACTED&x=1',
		);
	});

	it('replaces every token in a serialized batch', () => {
		const batch = JSON.stringify({
			entries: [
				{ message: 'Playback failed', context: { src: '/api/tracks/a/stream?token=one' } },
				{
					message: 'Cover failed',
					url: 'https://localhost/',
					context: { src: '/api/covers/b.jpg?token=two' },
				},
			],
		});

		const scrubbed = scrubMediaTokens(batch);

		expect(scrubbed).not.toContain('one');
		expect(scrubbed).not.toContain('two');
		expect(JSON.parse(scrubbed).entries[1].context.src).toBe('/api/covers/b.jpg?token=REDACTED');
	});

	it('leaves text without a token alone', () => {
		const text = 'tokens are fine; /api/albums?page=2; mytoken=keep';
		expect(scrubMediaTokens(text)).toBe(text);
	});
});
