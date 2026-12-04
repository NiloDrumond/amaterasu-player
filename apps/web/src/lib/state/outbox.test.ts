import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScrobbleParams } from '$lib/bindings/request/track/scrobble-params';
import { MemoryOfflineStore } from '$lib/offline/memory-offline-store';
import type { OutboxEntry } from '$lib/offline/records';
import type { ConnectivitySource } from './connectivity.svelte';
import { Outbox } from './outbox';
import { intervalTimer, type VisibilitySource } from './session-recheck';

const ANA = 'ana@example.com';
const BO = 'bo@example.com';

function fakeConnectivity(initial: boolean) {
	let online = initial;
	const listeners = new Set<(online: boolean) => void>();
	const source: ConnectivitySource = {
		isOnline: () => online,
		subscribe(onChange) {
			listeners.add(onChange);
			return () => listeners.delete(onChange);
		},
	};
	return {
		source,
		push(next: boolean) {
			online = next;
			for (const listener of listeners) listener(next);
		},
	};
}

function fakeVisibility(initial: boolean) {
	let visible = initial;
	const listeners = new Set<(visible: boolean) => void>();
	const source: VisibilitySource = {
		isVisible: () => visible,
		subscribe(onChange) {
			listeners.add(onChange);
			return () => listeners.delete(onChange);
		},
	};
	return {
		source,
		push(next: boolean) {
			visible = next;
			for (const listener of listeners) listener(next);
		},
	};
}

function entry(trackId: string, overrides: Partial<OutboxEntry> = {}): OutboxEntry {
	return {
		kind: 'scrobble',
		account: ANA,
		trackId,
		clientPlayId: `play-${trackId}`,
		playedAt: '2026-12-01T10:00:00.000Z',
		contextAlbumId: null,
		contextPlaylistId: null,
		...overrides,
	};
}

/** Lets settled sends and store calls run under fake timers. */
const settle = () => vi.advanceTimersByTimeAsync(0);

function setup({ online = true, visible = true } = {}) {
	const connectivity = fakeConnectivity(online);
	const visibility = fakeVisibility(visible);
	const store = new MemoryOfflineStore();
	const scrobble = vi.fn(
		async (_trackId: string, _params: ScrobbleParams): Promise<number | null> => 204,
	);
	const log = vi.fn();
	let ids = 0;
	const outbox = new Outbox({
		connectivity: connectivity.source,
		visibility: visibility.source,
		timer: intervalTimer,
		store,
		scrobble,
		log,
		now: () => new Date('2026-12-04T09:30:00.000Z'),
		newId: () => `id-${++ids}`,
	});
	return { connectivity, visibility, store, scrobble, log, outbox };
}

/** Which tracks were sent, in order. */
function sentTracks(scrobble: ReturnType<typeof setup>['scrobble']): string[] {
	return scrobble.mock.calls.map(([trackId]) => trackId);
}

describe('Outbox', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	describe('a live scrobble', () => {
		it('sends a client play id and no playedAt', async () => {
			const { scrobble, outbox } = setup();
			outbox.setAccount(ANA);

			await outbox.scrobble({ trackId: 't1', contextAlbumId: 'album-1', contextPlaylistId: null });

			expect(scrobble).toHaveBeenCalledWith('t1', {
				contextAlbumId: 'album-1',
				contextPlaylistId: null,
				clientPlayId: 'id-1',
			});
		});

		it('is queued for the account, with its id and time, when it gets no response', async () => {
			const { store, scrobble, outbox } = setup();
			outbox.setAccount(ANA);
			scrobble.mockResolvedValueOnce(null);

			await outbox.scrobble({ trackId: 't1', contextAlbumId: 'album-1', contextPlaylistId: null });

			expect(await store.listOutbox(ANA)).toEqual([
				{
					id: expect.any(Number),
					kind: 'scrobble',
					account: ANA,
					trackId: 't1',
					clientPlayId: 'id-1',
					playedAt: '2026-12-04T09:30:00.000Z',
					contextAlbumId: 'album-1',
					contextPlaylistId: null,
				},
			]);
		});

		it.each([204, 400, 401, 404, 500, 503])('is not queued when answered %s', async (status) => {
			const { store, scrobble, outbox } = setup();
			outbox.setAccount(ANA);
			scrobble.mockResolvedValueOnce(status);

			await outbox.scrobble({ trackId: 't1', contextAlbumId: null, contextPlaylistId: null });

			expect(await store.listOutbox(ANA)).toEqual([]);
		});

		it('is replayed with the same client play id and its time', async () => {
			const { scrobble, outbox } = setup();
			outbox.setAccount(ANA);
			await settle();
			scrobble.mockResolvedValueOnce(null);
			await outbox.scrobble({ trackId: 't1', contextAlbumId: null, contextPlaylistId: 'pl-1' });

			await outbox.replay();

			expect(scrobble).toHaveBeenLastCalledWith('t1', {
				contextAlbumId: null,
				contextPlaylistId: 'pl-1',
				clientPlayId: 'id-1',
				playedAt: '2026-12-04T09:30:00.000Z',
			});
		});
	});

	describe('replay', () => {
		/** Queues entries straight into the store, as a past session left them. */
		async function seeded(entries: OutboxEntry[], options?: Parameters<typeof setup>[0]) {
			const context = setup(options);
			for (const e of entries) await context.store.addOutboxEntry(e);
			return context;
		}

		it('sends the oldest entry first', async () => {
			const { scrobble, outbox } = await seeded([entry('b'), entry('c'), entry('a')]);
			outbox.setAccount(ANA);

			await outbox.replay();

			expect(sentTracks(scrobble)).toEqual(['b', 'c', 'a']);
		});

		it.each([200, 204])('drops an entry answered %s and carries on', async (status) => {
			const { store, scrobble, outbox } = await seeded([entry('a'), entry('b')]);
			scrobble.mockResolvedValueOnce(status);
			outbox.setAccount(ANA);

			await outbox.replay();

			expect(sentTracks(scrobble)).toEqual(['a', 'b']);
			expect(await store.listOutbox(ANA)).toEqual([]);
		});

		it.each([400, 403, 404, 422])(
			'drops an entry answered %s, logs it and carries on',
			async (status) => {
				const { store, scrobble, log, outbox } = await seeded([entry('a'), entry('b')]);
				scrobble.mockResolvedValueOnce(status);
				outbox.setAccount(ANA);

				await outbox.replay();

				expect(sentTracks(scrobble)).toEqual(['a', 'b']);
				expect(await store.listOutbox(ANA)).toEqual([]);
				expect(log).toHaveBeenCalledOnce();
				expect(log.mock.calls[0][1]).toMatchObject({ trackId: 'a', status });
			},
		);

		it.each([401, 500, 502, 503, null])(
			'keeps an entry answered %s and stops',
			async (status) => {
				const { store, scrobble, outbox } = await seeded([entry('a'), entry('b')]);
				scrobble.mockResolvedValueOnce(status);
				outbox.setAccount(ANA);

				await outbox.replay();

				expect(sentTracks(scrobble)).toEqual(['a']);
				const left = await store.listOutbox(ANA);
				expect(left.map((e) => e.trackId)).toEqual(['a', 'b']);
			},
		);

		it('sends only the current account’s entries and leaves the rest on the device', async () => {
			const { store, scrobble, outbox } = await seeded([
				entry('mine'),
				entry('theirs', { account: BO }),
			]);
			outbox.setAccount(ANA);

			await outbox.replay();

			expect(sentTracks(scrobble)).toEqual(['mine']);
			const theirs = await store.listOutbox(BO);
			expect(theirs.map((e) => e.trackId)).toEqual(['theirs']);
		});

		it('sends nothing without an account', async () => {
			const { scrobble, outbox } = await seeded([entry('a')]);

			await outbox.replay();

			expect(scrobble).not.toHaveBeenCalled();
		});

		it('leaves entries alone when the account signs out', async () => {
			const { store, scrobble, outbox } = await seeded([entry('a')]);
			outbox.setAccount(ANA);
			await settle();
			scrobble.mockClear();
			outbox.setAccount(null);

			await outbox.replay();

			expect(scrobble).not.toHaveBeenCalled();
		});
	});
});
