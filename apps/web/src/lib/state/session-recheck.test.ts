import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectivitySource } from './connectivity.svelte';
import { SessionRecheck } from './session-recheck';
import { intervalTimer, type VisibilitySource } from './triggers';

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

/** Lets a settled probe's continuation run under fake timers. */
const settle = () => vi.advanceTimersByTimeAsync(0);

function setup({ online = false, visible = true } = {}) {
	const connectivity = fakeConnectivity(online);
	const visibility = fakeVisibility(visible);
	const probe = vi.fn(async (): Promise<number | null> => null);
	const rerun = vi.fn();
	const recheck = new SessionRecheck({
		connectivity: connectivity.source,
		visibility: visibility.source,
		probe,
		rerun,
		timer: intervalTimer,
	});
	return { connectivity, visibility, probe, rerun, recheck };
}

describe('SessionRecheck', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it('probes every 30 seconds while stale', async () => {
		const { probe, recheck } = setup();
		recheck.setStale(true);

		await vi.advanceTimersByTimeAsync(29_999);
		expect(probe).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(probe).toHaveBeenCalledOnce();
		await vi.advanceTimersByTimeAsync(30_000);
		expect(probe).toHaveBeenCalledTimes(2);
	});

	it('reruns when the probe answers 200', async () => {
		const { probe, rerun, recheck } = setup();
		probe.mockResolvedValue(200);
		recheck.setStale(true);

		await vi.advanceTimersByTimeAsync(30_000);
		expect(rerun).toHaveBeenCalledOnce();
	});

	it('reruns when the probe answers 401', async () => {
		const { probe, rerun, recheck } = setup();
		probe.mockResolvedValue(401);
		recheck.setStale(true);

		await vi.advanceTimersByTimeAsync(30_000);
		expect(rerun).toHaveBeenCalledOnce();
	});

	it.each([null, 304, 403, 429, 500, 502, 503, 504])(
		'stays stale and keeps rechecking when the probe answers %s',
		async (status) => {
			const { probe, rerun, recheck } = setup();
			probe.mockResolvedValue(status);
			recheck.setStale(true);

			await vi.advanceTimersByTimeAsync(60_000);
			expect(rerun).not.toHaveBeenCalled();
			expect(probe).toHaveBeenCalledTimes(2);
		},
	);

	it('recovers once a later probe answers', async () => {
		const { probe, rerun, recheck } = setup();
		probe.mockResolvedValueOnce(null).mockResolvedValueOnce(503).mockResolvedValueOnce(200);
		recheck.setStale(true);

		await vi.advanceTimersByTimeAsync(60_000);
		expect(rerun).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(30_000);
		expect(rerun).toHaveBeenCalledOnce();
	});

	it('runs one probe at a time and ignores a trigger during a probe', async () => {
		const { connectivity, visibility, probe, rerun, recheck } = setup({ online: false });
		const answer = Promise.withResolvers<number | null>();
		probe.mockReturnValueOnce(answer.promise);
		recheck.setStale(true);

		connectivity.push(true);
		visibility.push(false);
		visibility.push(true);
		await settle();
		expect(probe).toHaveBeenCalledOnce();

		answer.resolve(200);
		await settle();
		expect(rerun).toHaveBeenCalledOnce();
		expect(probe).toHaveBeenCalledOnce();
	});

	it('probes again after a probe has finished', async () => {
		const { visibility, probe, recheck } = setup();
		recheck.setStale(true);

		visibility.push(false);
		visibility.push(true);
		await settle();
		visibility.push(false);
		visibility.push(true);
		await settle();
		expect(probe).toHaveBeenCalledTimes(2);
	});

	it('does not start another probe while the rerun is still running', async () => {
		const { visibility, probe, rerun, recheck } = setup();
		const finished = Promise.withResolvers<void>();
		probe.mockResolvedValue(200);
		rerun.mockReturnValueOnce(finished.promise);
		recheck.setStale(true);

		await vi.advanceTimersByTimeAsync(30_000);
		visibility.push(false);
		visibility.push(true);
		await settle();
		expect(probe).toHaveBeenCalledOnce();
		expect(rerun).toHaveBeenCalledOnce();

		finished.resolve();
		await settle();
		visibility.push(false);
		visibility.push(true);
		await settle();
		expect(probe).toHaveBeenCalledTimes(2);
	});

	it('does not rerun for a probe that lands after the session went fresh', async () => {
		const { visibility, probe, rerun, recheck } = setup();
		const answer = Promise.withResolvers<number | null>();
		probe.mockReturnValueOnce(answer.promise);
		recheck.setStale(true);
		visibility.push(false);
		visibility.push(true);
		await settle();

		recheck.setStale(false);
		answer.resolve(200);
		await settle();
		expect(rerun).not.toHaveBeenCalled();
	});

	it('checks on demand and reruns on a definite answer', async () => {
		const { probe, rerun, recheck } = setup();
		probe.mockResolvedValue(200);
		recheck.setStale(true);

		await recheck.check();
		expect(probe).toHaveBeenCalledOnce();
		expect(rerun).toHaveBeenCalledOnce();
	});

	it('does not rerun an on-demand check that gets a 5xx', async () => {
		const { probe, rerun, recheck } = setup();
		probe.mockResolvedValue(500);
		recheck.setStale(true);

		await recheck.check();
		expect(rerun).not.toHaveBeenCalled();
	});

	it('ignores an on-demand check when the session is not stale', async () => {
		const { probe, recheck } = setup();
		recheck.setStale(false);

		await recheck.check();
		expect(probe).not.toHaveBeenCalled();
	});

	it('ignores an on-demand check during a probe', async () => {
		const { probe, recheck } = setup();
		const answer = Promise.withResolvers<number | null>();
		probe.mockReturnValueOnce(answer.promise);
		recheck.setStale(true);

		void recheck.check();
		void recheck.check();
		await settle();
		expect(probe).toHaveBeenCalledOnce();
		answer.resolve(null);
		await settle();
	});

	it('probes on a connectivity transition from offline to online', async () => {
		const { connectivity, probe, recheck } = setup({ online: false });
		recheck.setStale(true);

		connectivity.push(true);
		await settle();
		expect(probe).toHaveBeenCalledOnce();
	});

	it('does not probe when connectivity reports online without a transition', async () => {
		const { connectivity, probe, recheck } = setup({ online: true });
		recheck.setStale(true);

		// The Capacitor source repeats its status once the native answer lands.
		connectivity.push(true);
		await settle();
		expect(probe).not.toHaveBeenCalled();
	});

	it('probes when the tab becomes visible', async () => {
		const { visibility, probe, recheck } = setup({ visible: false });
		recheck.setStale(true);

		visibility.push(true);
		await settle();
		expect(probe).toHaveBeenCalledOnce();
	});

	it('does not tick while the tab is hidden', async () => {
		const { visibility, probe, recheck } = setup({ visible: true });
		recheck.setStale(true);

		visibility.push(false);
		await vi.advanceTimersByTimeAsync(120_000);
		expect(probe).not.toHaveBeenCalled();
	});

	it('does not tick when it starts in a hidden tab', async () => {
		const { probe, recheck } = setup({ visible: false });
		recheck.setStale(true);

		await vi.advanceTimersByTimeAsync(120_000);
		expect(probe).not.toHaveBeenCalled();
	});

	it('ticks again after the tab comes back', async () => {
		const { visibility, probe, recheck } = setup({ visible: false });
		recheck.setStale(true);
		visibility.push(true);
		await settle();
		probe.mockClear();

		await vi.advanceTimersByTimeAsync(30_000);
		expect(probe).toHaveBeenCalledOnce();
	});

	it('does nothing when the session is not stale', async () => {
		const { connectivity, visibility, probe, recheck } = setup({ online: false });
		recheck.setStale(false);

		connectivity.push(true);
		visibility.push(false);
		visibility.push(true);
		await vi.advanceTimersByTimeAsync(120_000);
		expect(probe).not.toHaveBeenCalled();
	});

	it('stops when the session goes fresh', async () => {
		const { connectivity, visibility, probe, recheck } = setup({ online: false });
		recheck.setStale(true);
		recheck.setStale(false);

		connectivity.push(true);
		visibility.push(false);
		visibility.push(true);
		await vi.advanceTimersByTimeAsync(120_000);
		expect(probe).not.toHaveBeenCalled();
	});

	it('keeps one timer when told it is stale again', async () => {
		const { probe, recheck } = setup();
		recheck.setStale(true);
		await vi.advanceTimersByTimeAsync(10_000);
		recheck.setStale(true);

		await vi.advanceTimersByTimeAsync(20_000);
		expect(probe).toHaveBeenCalledOnce();
		// A second timer started at 10s would land here.
		await vi.advanceTimersByTimeAsync(10_000);
		expect(probe).toHaveBeenCalledOnce();
	});

	it('starts rechecking again when the session goes stale a second time', async () => {
		const { probe, recheck } = setup();
		recheck.setStale(true);
		recheck.setStale(false);
		recheck.setStale(true);

		await vi.advanceTimersByTimeAsync(30_000);
		expect(probe).toHaveBeenCalledOnce();
	});

	describe('retry, for a session that is not stale', () => {
		it('probes without a stale session', async () => {
			const { probe, recheck } = setup();

			await recheck.retry();

			expect(probe).toHaveBeenCalledOnce();
		});

		it.each([200, 401])('reruns when the probe answers %s', async (status) => {
			const { probe, rerun, recheck } = setup();
			probe.mockResolvedValue(status);

			await recheck.retry();

			expect(rerun).toHaveBeenCalledOnce();
		});

		it.each([null, 500, 502, 503, 504])(
			'does not rerun when the probe answers %s',
			async (status) => {
				const { probe, rerun, recheck } = setup();
				probe.mockResolvedValue(status);

				await recheck.retry();

				expect(rerun).not.toHaveBeenCalled();
			},
		);

		it('is ignored during a running probe', async () => {
			const { probe, recheck } = setup();
			probe.mockReturnValue(new Promise(() => {}));

			void recheck.retry();
			void recheck.retry();

			expect(probe).toHaveBeenCalledOnce();
		});

		it('starts no timer', async () => {
			const { probe, recheck } = setup();

			await recheck.retry();
			await vi.advanceTimersByTimeAsync(60_000);

			expect(probe).toHaveBeenCalledOnce();
		});
	});
});
