import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserPreferences } from '$lib/bindings/response/user/user-preferences';
import { getVolume, initUserPreferences, setVolume } from './user-preferences.svelte';

const server: UserPreferences = { tableColumns: { tracks: { album: false } }, volume: 0.9 };
const cached: UserPreferences = { tableColumns: {}, volume: 0.2 };

describe('user preferences', () => {
	const fetchMock = vi.fn(async (..._args: unknown[]) => new Response(null, { status: 204 }));
	const saved = () =>
		fetchMock.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string));

	beforeEach(() => {
		vi.useFakeTimers();
		fetchMock.mockClear();
		vi.stubGlobal('window', {});
		vi.stubGlobal('fetch', fetchMock);
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('saves a change from a fresh session', async () => {
		initUserPreferences(server);
		setVolume(0.5);
		await vi.runAllTimersAsync();
		expect(saved()).toEqual([{ preferences: { ...server, volume: 0.5 } }]);
	});

	it('never saves from a stale session, whose preferences are only a cached copy', async () => {
		initUserPreferences(cached, { stale: true });
		setVolume(0.5);
		await vi.runAllTimersAsync();
		expect(getVolume()).toBe(0.5);
		expect(saved()).toEqual([]);
	});

	it('going fresh takes the server preferences and saves again', async () => {
		initUserPreferences(cached, { stale: true });
		setVolume(0.5);
		initUserPreferences(server);
		await vi.runAllTimersAsync();
		expect(saved()).toEqual([]);

		setVolume(0.7);
		await vi.runAllTimersAsync();
		expect(saved()).toEqual([{ preferences: { ...server, volume: 0.7 } }]);
	});

	it('a save pending when the session is re-initialised is dropped', async () => {
		initUserPreferences(server);
		setVolume(0.5);
		initUserPreferences(cached, { stale: true });
		await vi.runAllTimersAsync();
		expect(saved()).toEqual([]);
	});
});
