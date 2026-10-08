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
