import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaTokenResponse } from '$lib/bindings/response/auth/media-token-response';
import type { Result } from './api';
import { MediaTokenHolder } from './media-token';

const HOUR = 60 * 60 * 1000;
const START = Date.UTC(2026, 11, 9, 12, 0, 0);

/** Lets a settled mint's continuation run under fake timers. */
const settle = () => vi.advanceTimersByTimeAsync(0);

function minted(token: string, at = Date.now()): Result<MediaTokenResponse> {
	return {
		data: { token, expiresAt: new Date(at + 6 * HOUR).toISOString() },
		error: null,
		status: 200,
	};
}

const UNREACHABLE: Result<MediaTokenResponse> = {
	data: null,
	error: 'Failed to fetch',
	status: null,
};

function setup() {
	let n = 0;
	const mint = vi.fn(async () => minted(`token-${++n}`));
	const holder = new MediaTokenHolder({ mint });
	return { mint, holder };
}

describe('MediaTokenHolder', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(START);
	});
	afterEach(() => vi.useRealTimers());

	it('holds no token and mints nothing before it starts', () => {
		const { holder, mint } = setup();

		expect(holder.current()).toBeNull();
		expect(mint).not.toHaveBeenCalled();
	});

	it('mints on start and holds the token', async () => {
		const { holder, mint } = setup();

		await holder.start();

		expect(mint).toHaveBeenCalledTimes(1);
		expect(holder.current()).toBe('token-1');
	});

	it('does not mint again on start while it holds a fresh token', async () => {
		// Sign-in starts it, then the protected layout starts it again.
		const { holder, mint } = setup();

		await holder.start();
		await holder.start();

		expect(mint).toHaveBeenCalledTimes(1);
	});

	it('refreshes at half-life', async () => {
		const { holder, mint } = setup();
		await holder.start();

		await vi.advanceTimersByTimeAsync(3 * HOUR - 1000);
		expect(mint).toHaveBeenCalledTimes(1);
		expect(holder.current()).toBe('token-1');

		await vi.advanceTimersByTimeAsync(1000);
		expect(mint).toHaveBeenCalledTimes(2);
		expect(holder.current()).toBe('token-2');

		// And keeps doing so.
		await vi.advanceTimersByTimeAsync(3 * HOUR);
		expect(holder.current()).toBe('token-3');
	});

	it('mints on demand when the token has expired', async () => {
		// A device asleep through the refresh: the timer never fired.
		const mint = vi
			.fn<() => Promise<Result<MediaTokenResponse>>>()
			.mockResolvedValueOnce(minted('old'))
			.mockImplementation(async () => minted('fresh'));
		const holder = new MediaTokenHolder({ mint, schedule: () => () => {} });
		await holder.start();

		vi.setSystemTime(START + 7 * HOUR);
		expect(holder.current()).toBeNull();
		await settle();

		expect(mint).toHaveBeenCalledTimes(2);
		expect(holder.current()).toBe('fresh');
	});

	it('ensure() mints when expired and answers the fresh token', async () => {
		const mint = vi
			.fn<() => Promise<Result<MediaTokenResponse>>>()
			.mockResolvedValueOnce(minted('old'))
			.mockImplementation(async () => minted('fresh'));
		const holder = new MediaTokenHolder({ mint, schedule: () => () => {} });
		await holder.start();

		vi.setSystemTime(START + 7 * HOUR);

		await expect(holder.ensure()).resolves.toBe('fresh');
	});

	it('renew() mints a new token even while the one held looks fresh', async () => {
		// The Server rejected it: its clock, not this device's, decides expiry.
		const { holder, mint } = setup();
		await holder.start();

		await expect(holder.renew()).resolves.toBe('token-2');

		expect(mint).toHaveBeenCalledTimes(2);
		expect(holder.current()).toBe('token-2');
	});

	it('renew() answers null when the Server cannot be reached', async () => {
		const mint = vi
			.fn<() => Promise<Result<MediaTokenResponse>>>()
			.mockResolvedValueOnce(minted('first'))
			.mockResolvedValue(UNREACHABLE);
		const holder = new MediaTokenHolder({ mint });
		await holder.start();

		await expect(holder.renew()).resolves.toBeNull();
	});

	it('mints once for several readers at the same time', async () => {
		const { holder, mint } = setup();

		await Promise.all([holder.ensure(), holder.ensure(), holder.start()]);

		expect(mint).toHaveBeenCalledTimes(1);
	});

	it('stays empty without throwing when the Server is unreachable', async () => {
		const mint = vi.fn(async () => UNREACHABLE);
		const holder = new MediaTokenHolder({ mint });

		await expect(holder.start()).resolves.toBeUndefined();
		expect(holder.current()).toBeNull();
		await expect(holder.ensure()).resolves.toBeNull();
	});

	it('stays empty without throwing when minting rejects', async () => {
		const mint = vi.fn(async (): Promise<Result<MediaTokenResponse>> => {
			throw new TypeError('Failed to fetch');
		});
		const holder = new MediaTokenHolder({ mint });

		await expect(holder.start()).resolves.toBeUndefined();
		expect(holder.current()).toBeNull();
	});

	it('keeps the token it holds when a refresh cannot reach the Server, and retries', async () => {
		const mint = vi
			.fn<() => Promise<Result<MediaTokenResponse>>>()
			.mockResolvedValueOnce(minted('first'))
			.mockResolvedValueOnce(UNREACHABLE)
			.mockImplementation(async () => minted('second'));
		const holder = new MediaTokenHolder({ mint });
		await holder.start();

		await vi.advanceTimersByTimeAsync(3 * HOUR);
		expect(holder.current()).toBe('first');

		await vi.advanceTimersByTimeAsync(60_000);
		expect(holder.current()).toBe('second');
	});

	it('clear() drops the token and stops refreshing', async () => {
		const { holder, mint } = setup();
		await holder.start();

		holder.clear();
		await vi.advanceTimersByTimeAsync(6 * HOUR);

		expect(mint).toHaveBeenCalledTimes(1);
	});

	it('drops the token when the Server says the session is gone', async () => {
		const mint = vi
			.fn<() => Promise<Result<MediaTokenResponse>>>()
			.mockResolvedValueOnce(minted('first'))
			.mockResolvedValue({ data: null, error: 'Unauthorized', status: 401 });
		const holder = new MediaTokenHolder({ mint });
		await holder.start();

		await vi.advanceTimersByTimeAsync(3 * HOUR);

		expect(mint).toHaveBeenCalledTimes(2);
		expect(holder.current()).toBeNull();
		// Nor does it keep asking: the next start, after a sign-in, does.
		await settle();
		expect(mint).toHaveBeenCalledTimes(2);
	});

	it('does not ask again on every read while the Server is unreachable', async () => {
		const mint = vi.fn(async () => UNREACHABLE);
		const holder = new MediaTokenHolder({ mint });
		await holder.start();

		for (let i = 0; i < 20; i++) holder.current();
		await settle();

		expect(mint).toHaveBeenCalledTimes(1);
	});
});
