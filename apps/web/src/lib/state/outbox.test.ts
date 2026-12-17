import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScrobbleParams } from '$lib/bindings/request/track/scrobble-params';
import { MemoryOfflineStore } from '$lib/offline/memory-offline-store';
import type { OutboxEntry, ScrobbleOutboxEntry } from '$lib/offline/records';
import type { ConnectivitySource } from './connectivity.svelte';
import { Outbox, type FavoriteAnswer } from './outbox';
import { intervalTimer, type VisibilitySource } from './triggers';

const ANA = 'account-ana';
const BO = 'account-bo';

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

function entry(trackId: string, overrides: Partial<ScrobbleOutboxEntry> = {}): OutboxEntry {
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

function favoriteEntry(trackId: string, favorite: boolean, account: string = ANA): OutboxEntry {
	return { kind: 'favorite', account, trackId, favorite };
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
	const favorite = vi.fn(
		async (_trackId: string, _favorite: boolean): Promise<FavoriteAnswer> => ({
			status: 204,
			error: null,
		}),
	);
	const overrides = new Map<string, boolean>();
	const log = vi.fn();
	let ids = 0;
	const outbox = new Outbox({
		connectivity: connectivity.source,
		visibility: visibility.source,
		timer: intervalTimer,
		store,
		scrobble,
		favorite,
		overrides: {
			set: (trackId, value) => overrides.set(trackId, value),
			clear: (trackId) => overrides.delete(trackId),
			clearAll: () => overrides.clear(),
		},
		log,
		now: () => new Date('2026-12-04T09:30:00.000Z'),
		newId: () => `id-${++ids}`,
	});
	return { connectivity, visibility, store, scrobble, favorite, overrides, log, outbox };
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

		it.each([null, 502, 503, 504])(
			'is queued for the account, with its id and time, when answered %s (no response)',
			async (status) => {
				const { store, scrobble, outbox } = setup();
				outbox.setAccount(ANA);
				scrobble.mockResolvedValueOnce(status);

				await outbox.scrobble({
					trackId: 't1',
					contextAlbumId: 'album-1',
					contextPlaylistId: null,
				});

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
			},
		);

		it.each([204, 400, 401, 404, 500])('is not queued when answered %s', async (status) => {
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

	describe('a favourite change', () => {
		it.each([
			[null, 'Network error'],
			[502, 'Bad Gateway'],
			[503, 'Service Unavailable'],
			[504, 'Gateway Timeout'],
		])(
			'keeps the heart, shows no error and is queued when answered %s (no response)',
			async (status, message) => {
				const { store, favorite, overrides, outbox } = setup();
				outbox.setAccount(ANA);
				favorite.mockResolvedValueOnce({ status, error: message });

				const error = await outbox.favorite('t1', true);

				expect(error).toBeNull();
				expect(overrides.get('t1')).toBe(true);
				expect(await store.listOutbox(ANA)).toEqual([
					{ id: expect.any(Number), kind: 'favorite', account: ANA, trackId: 't1', favorite: true },
				]);
			},
		);

		it.each([400, 404, 500])(
			'reverts, answers the error and queues nothing when answered %s',
			async (status) => {
				const { store, favorite, overrides, outbox } = setup();
				outbox.setAccount(ANA);
				favorite.mockResolvedValueOnce({ status, error: 'Nope' });

				const error = await outbox.favorite('t1', true);

				expect(error).toBe('Nope');
				expect(overrides.has('t1')).toBe(false);
				expect(await store.listOutbox(ANA)).toEqual([]);
			},
		);

		it('keeps the heart and answers no error when sent', async () => {
			const { overrides, favorite, outbox } = setup();
			outbox.setAccount(ANA);

			const error = await outbox.favorite('t1', false);

			expect(error).toBeNull();
			expect(favorite).toHaveBeenCalledWith('t1', false);
			expect(overrides.get('t1')).toBe(false);
		});

		it('leaves one entry, the last action, when toggled repeatedly', async () => {
			const { store, favorite, outbox } = setup();
			outbox.setAccount(ANA);
			favorite.mockResolvedValue({ status: null, error: 'Network error' });

			await outbox.favorite('t1', true);
			await outbox.favorite('t1', false);
			await outbox.favorite('t1', true);
			await outbox.favorite('t2', true);
			await outbox.favorite('t1', false);

			const left = await store.listOutbox(ANA);
			expect(left.map((e) => e.kind === 'favorite' && [e.trackId, e.favorite])).toEqual([
				['t2', true],
				['t1', false],
			]);
		});

		it('drops a waiting change once a later one is sent', async () => {
			const { store, favorite, overrides, outbox } = setup();
			outbox.setAccount(ANA);
			favorite.mockResolvedValueOnce({ status: null, error: 'Network error' });
			await outbox.favorite('t1', true);

			await outbox.favorite('t1', false);

			expect(await store.listOutbox(ANA)).toEqual([]);
			expect(overrides.get('t1')).toBe(false);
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

		it.each([401, 500, 502, 503, 504, null])(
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

		it('sends a favourite change in order with the plays', async () => {
			const { scrobble, favorite, outbox } = await seeded([
				entry('a'),
				favoriteEntry('f', false),
				entry('b'),
			]);
			const order: string[] = [];
			scrobble.mockImplementation(async (trackId) => (order.push(trackId), 204));
			favorite.mockImplementation(
				async (trackId) => (order.push(trackId), { status: 204, error: null }),
			);
			outbox.setAccount(ANA);

			await outbox.replay();

			expect(order).toEqual(['a', 'f', 'b']);
			expect(favorite).toHaveBeenCalledWith('f', false);
		});

		it('keeps a favourite change that gets no response', async () => {
			const { store, favorite, overrides, outbox } = await seeded([favoriteEntry('f', true)]);
			favorite.mockResolvedValueOnce({ status: null, error: 'Network error' });
			outbox.setAccount(ANA);

			await outbox.replay();

			expect(await store.listOutbox(ANA)).toHaveLength(1);
			expect(overrides.get('f')).toBe(true);
		});

		it('keeps the heart of a favourite change once sent', async () => {
			const { store, overrides, outbox } = await seeded([favoriteEntry('f', true)]);
			outbox.setAccount(ANA);

			await outbox.replay();

			expect(await store.listOutbox(ANA)).toEqual([]);
			expect(overrides.get('f')).toBe(true);
		});

		it('clears the override of a dropped favourite change', async () => {
			const { store, favorite, overrides, log, outbox } = await seeded([
				favoriteEntry('gone', true),
				favoriteEntry('kept', false),
			]);
			favorite.mockResolvedValueOnce({ status: 404, error: 'Not found' });
			outbox.setAccount(ANA);

			await outbox.replay();

			expect(await store.listOutbox(ANA)).toEqual([]);
			expect(overrides.has('gone')).toBe(false);
			expect(overrides.get('kept')).toBe(false);
			expect(log.mock.calls[0][1]).toMatchObject({
				kind: 'favorite',
				trackId: 'gone',
				status: 404,
			});
		});

		it('seeds the favourite overrides on start, for the current account only', async () => {
			const { favorite, overrides, outbox } = await seeded([
				favoriteEntry('mine', true),
				favoriteEntry('unloved', false),
				entry('played'),
				favoriteEntry('theirs', true, BO),
			]);
			favorite.mockResolvedValue({ status: null, error: 'Network error' });

			outbox.setAccount(ANA);
			await settle();

			expect(Object.fromEntries(overrides)).toEqual({ mine: true, unloved: false });
		});

		it.each([BO, null])(
			'forgets the previous account’s hearts when the account becomes %s',
			async (next) => {
				const { overrides, outbox } = await seeded([favoriteEntry('theirs', true, BO)]);
				outbox.setAccount(ANA);
				await outbox.favorite('mine', true);

				outbox.setAccount(next);
				await settle();

				expect(Object.fromEntries(overrides)).toEqual(next === BO ? { theirs: true } : {});
			},
		);

		it('does not put back a waiting change over a live toggle on a later replay', async () => {
			const { favorite, overrides, outbox } = await seeded([favoriteEntry('f', true)]);
			favorite.mockResolvedValue({ status: null, error: 'Network error' });
			outbox.setAccount(ANA);
			await settle();
			const live = Promise.withResolvers<FavoriteAnswer>();
			favorite.mockReturnValueOnce(live.promise);

			void outbox.favorite('f', false);
			await outbox.replay();

			expect(overrides.get('f')).toBe(false);
		});

		it('does not send a change dropped after the replay listed it', async () => {
			const { favorite, scrobble, outbox } = await seeded([entry('a'), favoriteEntry('f', true)]);
			const answer = Promise.withResolvers<number | null>();
			scrobble.mockReturnValueOnce(answer.promise);
			outbox.setAccount(ANA);
			await settle();

			await outbox.favorite('f', false);
			answer.resolve(204);
			await settle();

			expect(favorite.mock.calls).toEqual([['f', false]]);
		});

		it('sends nothing without an account', async () => {
			const { scrobble, outbox } = await seeded([entry('a')]);

			await outbox.replay();

			expect(scrobble).not.toHaveBeenCalled();
		});

		it('leaves entries alone when the account signs out', async () => {
			const { store, scrobble, outbox } = await seeded([entry('a')]);
			scrobble.mockResolvedValue(null);
			outbox.setAccount(ANA);
			await outbox.replay();

			outbox.setAccount(null);
			await outbox.replay();

			expect(await store.listOutbox(ANA)).toHaveLength(1);
		});

		it('stops sending an account’s entries once another account takes over', async () => {
			const { store, scrobble, outbox } = await seeded([
				entry('a'),
				entry('b'),
				entry('c', { account: BO }),
			]);
			const answer = Promise.withResolvers<number | null>();
			scrobble.mockReturnValueOnce(answer.promise);
			outbox.setAccount(ANA);
			await settle();

			outbox.setAccount(BO);
			answer.resolve(204);
			await settle();

			expect(sentTracks(scrobble)).toEqual(['a', 'c']);
			const left = await store.listOutbox(ANA);
			expect(left.map((e) => e.trackId)).toEqual(['b']);
		});
	});

	describe('triggers', () => {
		async function started(entries: OutboxEntry[], options?: Parameters<typeof setup>[0]) {
			const context = setup(options);
			for (const e of entries) await context.store.addOutboxEntry(e);
			// Every send fails until a test says otherwise, so entries stay waiting.
			context.scrobble.mockResolvedValue(null);
			const listOutbox = vi.spyOn(context.store, 'listOutbox');
			const stop = context.outbox.start();
			context.outbox.setAccount(ANA);
			await settle();
			return { ...context, listOutbox, stop };
		}

		it('replays on launch', async () => {
			const { scrobble } = await started([entry('a')]);

			expect(sentTracks(scrobble)).toEqual(['a']);
		});

		it('replays on a connectivity transition to online', async () => {
			const { connectivity, scrobble } = await started([entry('a')], { online: false });
			scrobble.mockClear();

			connectivity.push(true);
			await settle();

			expect(sentTracks(scrobble)).toEqual(['a']);
		});

		it('does not replay when connectivity repeats online', async () => {
			const { connectivity, scrobble } = await started([entry('a')], { online: true });
			scrobble.mockClear();

			connectivity.push(true);
			await settle();

			expect(scrobble).not.toHaveBeenCalled();
		});

		it('replays when the tab becomes visible', async () => {
			const { visibility, scrobble } = await started([entry('a')], { visible: false });
			scrobble.mockClear();

			visibility.push(true);
			await settle();

			expect(sentTracks(scrobble)).toEqual(['a']);
		});

		it('replays every 30 seconds while entries wait', async () => {
			const { scrobble } = await started([entry('a')]);
			scrobble.mockClear();

			await vi.advanceTimersByTimeAsync(29_999);
			expect(scrobble).not.toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(1);
			expect(scrobble).toHaveBeenCalledOnce();
			await vi.advanceTimersByTimeAsync(30_000);
			expect(scrobble).toHaveBeenCalledTimes(2);
		});

		it('does not tick while the tab is hidden', async () => {
			const { visibility, scrobble } = await started([entry('a')]);
			scrobble.mockClear();

			visibility.push(false);
			await vi.advanceTimersByTimeAsync(120_000);

			expect(scrobble).not.toHaveBeenCalled();
		});

		it('does not tick when it starts in a hidden tab', async () => {
			const { scrobble } = await started([entry('a')], { visible: false });
			scrobble.mockClear();

			await vi.advanceTimersByTimeAsync(120_000);

			expect(scrobble).not.toHaveBeenCalled();
		});

		it('does nothing on any trigger with no entries for this account', async () => {
			const { connectivity, visibility, listOutbox } = await started(
				[entry('theirs', { account: BO })],
				{ online: false },
			);
			listOutbox.mockClear();

			connectivity.push(true);
			visibility.push(false);
			visibility.push(true);
			await vi.advanceTimersByTimeAsync(120_000);

			expect(listOutbox).not.toHaveBeenCalled();
		});

		it('stops ticking once every entry is sent', async () => {
			const { scrobble, listOutbox } = await started([entry('a')]);
			scrobble.mockResolvedValue(204);
			await vi.advanceTimersByTimeAsync(30_000);
			listOutbox.mockClear();
			scrobble.mockClear();

			await vi.advanceTimersByTimeAsync(120_000);

			expect(listOutbox).not.toHaveBeenCalled();
			expect(scrobble).not.toHaveBeenCalled();
		});

		it('starts ticking once a scrobble is queued', async () => {
			const { scrobble, outbox } = await started([]);
			await outbox.scrobble({ trackId: 't1', contextAlbumId: null, contextPlaylistId: null });
			scrobble.mockClear();

			await vi.advanceTimersByTimeAsync(30_000);

			expect(sentTracks(scrobble)).toEqual(['t1']);
		});

		it('runs one replay at a time and ignores a trigger during one', async () => {
			const { connectivity, visibility, scrobble } = await started([entry('a'), entry('b')], {
				online: false,
			});
			const answer = Promise.withResolvers<number | null>();
			scrobble.mockClear().mockReturnValueOnce(answer.promise);
			visibility.push(false);
			visibility.push(true);
			await settle();

			connectivity.push(true);
			visibility.push(false);
			visibility.push(true);
			await settle();
			expect(sentTracks(scrobble)).toEqual(['a']);

			answer.resolve(204);
			await settle();
			expect(sentTracks(scrobble)).toEqual(['a', 'b']);
		});

		it('stops listening once stopped', async () => {
			const { connectivity, visibility, scrobble, stop } = await started([entry('a')], {
				online: false,
			});
			scrobble.mockClear();
			stop();

			connectivity.push(true);
			visibility.push(false);
			visibility.push(true);
			await vi.advanceTimersByTimeAsync(120_000);

			expect(scrobble).not.toHaveBeenCalled();
		});
	});
});
