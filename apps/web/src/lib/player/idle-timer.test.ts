import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { IdleTimer } from './idle-timer.svelte';

describe('IdleTimer', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('goes idle after the delay once poked', () => {
		const timer = new IdleTimer(5000, () => true);
		timer.poke();
		expect(timer.idle).toBe(false);
		vi.advanceTimersByTime(4999);
		expect(timer.idle).toBe(false);
		vi.advanceTimersByTime(1);
		expect(timer.idle).toBe(true);
	});

	it('never goes idle while the predicate is false', () => {
		const timer = new IdleTimer(5000, () => false);
		timer.poke();
		vi.advanceTimersByTime(60_000);
		expect(timer.idle).toBe(false);
	});

	// The regression that motivated the predicate being a callback: the pointer
	// handlers poke on every movement, so a paused player would have armed a
	// countdown and hidden its own transport five seconds later.
	it('does not arm on a poke once the predicate turns false', () => {
		let playing = true;
		const timer = new IdleTimer(5000, () => playing);

		playing = false;
		timer.poke();
		vi.advanceTimersByTime(60_000);
		expect(timer.idle).toBe(false);
	});

	it('wakes and re-arms on each poke', () => {
		const timer = new IdleTimer(5000, () => true);
		timer.poke();
		vi.advanceTimersByTime(4000);
		timer.poke();
		vi.advanceTimersByTime(4000);
		expect(timer.idle).toBe(false);
		vi.advanceTimersByTime(1000);
		expect(timer.idle).toBe(true);

		timer.poke();
		expect(timer.idle).toBe(false);
	});

	it('stop() wakes it and cancels a pending countdown', () => {
		const timer = new IdleTimer(5000, () => true);
		timer.poke();
		vi.advanceTimersByTime(5000);
		expect(timer.idle).toBe(true);

		timer.stop();
		expect(timer.idle).toBe(false);
		vi.advanceTimersByTime(60_000);
		expect(timer.idle).toBe(false);
	});
});
