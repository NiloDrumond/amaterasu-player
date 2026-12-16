import { describe, expect, it, vi, beforeEach } from 'vitest';
import { isHttpError } from '@sveltejs/kit';
import type { Result } from '$lib/services/api';

const home = vi.hoisted(() => ({
	getPinnedPlaylists: vi.fn(),
	getListenAgain: vi.fn(),
	getForgottenFavorites: vi.fn(),
	getRecentlyAddedAlbums: vi.fn(),
}));
vi.mock('$lib/services/home-service', () => home);

const { load } = await import('./+page');

const ok = (data: unknown[] = []): Result<unknown[]> => ({ data, error: null, status: 200 });
const unreachable: Result<unknown[]> = { data: null, error: 'Network error', status: null };
const serverError: Result<unknown[]> = { data: null, error: 'boom', status: 500 };

// Only the parts of the load event the home load reads.
const run = async () => load({ fetch } as Parameters<typeof load>[0]);

async function thrown(promise: Promise<unknown>): Promise<unknown> {
	try {
		await promise;
	} catch (e) {
		return e;
	}
	throw new Error('expected the load to throw');
}

describe('home load', () => {
	beforeEach(() => {
		for (const fn of Object.values(home)) fn.mockResolvedValue(ok());
	});

	it('shows the offline page when the Server cannot be reached', async () => {
		for (const fn of Object.values(home)) fn.mockResolvedValue(unreachable);

		const err = await thrown(run());

		expect(isHttpError(err)).toBe(true);
		expect(err).toMatchObject({ status: 503, body: { offline: true } });
	});

	it('shows the offline page when only some sections cannot be reached', async () => {
		home.getListenAgain.mockResolvedValue(unreachable);

		await expect(run()).rejects.toMatchObject({ status: 503, body: { offline: true } });
	});

	it('keeps an empty section when the Server answers with an error', async () => {
		home.getListenAgain.mockResolvedValue(serverError);
		home.getRecentlyAddedAlbums.mockResolvedValue(ok([{ id: 'a' }]));

		const data = await run();

		expect(data).toMatchObject({ listenAgain: [], recentlyAdded: [{ id: 'a' }] });
	});
});
