import { describe, expect, it, vi } from 'vitest';
import { notificationPrompt } from './notification-permission';

describe('notificationPrompt', () => {
	it('asks for notification permission the first time playback starts', () => {
		const plugin = { request: vi.fn(async () => ({ notifications: 'granted' })) };

		notificationPrompt(plugin)();

		expect(plugin.request).toHaveBeenCalledOnce();
	});

	it('asks only once however often playback starts', () => {
		const plugin = { request: vi.fn(async () => ({ notifications: 'denied' })) };
		const onPlaybackStarted = notificationPrompt(plugin);

		onPlaybackStarted();
		onPlaybackStarted();
		onPlaybackStarted();

		expect(plugin.request).toHaveBeenCalledOnce();
	});

	it('does nothing outside the app', () => {
		expect(() => notificationPrompt(null)()).not.toThrow();
	});

	it('ignores a failed request, so playback goes on', async () => {
		const plugin = { request: vi.fn(async () => Promise.reject(new Error('no activity'))) };
		const unhandled = vi.fn();
		process.on('unhandledRejection', unhandled);

		notificationPrompt(plugin)();
		await new Promise((resolve) => setTimeout(resolve, 0));

		process.off('unhandledRejection', unhandled);
		expect(unhandled).not.toHaveBeenCalled();
	});
});
