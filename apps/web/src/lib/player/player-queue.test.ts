import { describe, expect, it } from 'vitest';
import { PlayerState } from './player.svelte';

describe('toggleQueue', () => {
	it('closes the full-screen view when the queue opens', () => {
		const player = new PlayerState();
		player.focusedOpen = true;

		player.toggleQueue();

		// On a phone the queue is only reachable from the full-screen player, so
		// leaving that open would stack the queue on top of it and hide the
		// player bar behind both.
		expect(player.queueOpen).toBe(true);
		expect(player.focusedOpen).toBe(false);
	});

	it('leaves the full-screen view alone when the queue closes', () => {
		const player = new PlayerState();
		player.queueOpen = true;
		player.focusedOpen = true;

		player.toggleQueue();

		expect(player.queueOpen).toBe(false);
		// Closing the queue must not reopen or otherwise disturb the full-screen
		// view — only opening is mutually exclusive.
		expect(player.focusedOpen).toBe(true);
	});

	it('still toggles the queue on its own', () => {
		const player = new PlayerState();

		player.toggleQueue();
		expect(player.queueOpen).toBe(true);

		player.toggleQueue();
		expect(player.queueOpen).toBe(false);
	});
});

describe('openFocused', () => {
	it('closes the queue drawer', () => {
		const player = new PlayerState();
		player.queueOpen = true;

		player.openFocused();

		// The mirror of toggleQueue's guard. The drawer renders above the
		// full-screen view, so leaving it open covers the view with a panel and
		// leaves a dead strip where the hidden player bar sits.
		expect(player.focusedOpen).toBe(true);
		expect(player.queueOpen).toBe(false);
	});

	it('leaves the queue alone when the full-screen view closes', () => {
		const player = new PlayerState();
		player.queueOpen = true;
		player.focusedOpen = true;

		player.closeFocused();

		expect(player.focusedOpen).toBe(false);
		// Only opening is mutually exclusive, so a queue the user opened from the
		// desktop toolbar survives dismissing the full-screen view.
		expect(player.queueOpen).toBe(true);
	});
});

describe('toggleFocused', () => {
	// The keyboard shortcut goes through toggleFocused rather than openFocused,
	// so without delegation it would reproduce the bug the guard exists to fix.
	it('closes the queue drawer when it opens the view', () => {
		const player = new PlayerState();
		player.queueOpen = true;

		player.toggleFocused();

		expect(player.focusedOpen).toBe(true);
		expect(player.queueOpen).toBe(false);
	});

	it('still toggles the view on its own', () => {
		const player = new PlayerState();

		player.toggleFocused();
		expect(player.focusedOpen).toBe(true);

		player.toggleFocused();
		expect(player.focusedOpen).toBe(false);
	});
});
