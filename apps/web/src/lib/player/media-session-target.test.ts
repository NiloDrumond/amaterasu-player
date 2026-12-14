import { describe, expect, it, vi } from 'vitest';
import { nativeMediaSessionTarget } from './media-session-target';

function fakePlugin() {
	return {
		setMetadata: vi.fn(async (_options: unknown) => {}),
		setPlaybackState: vi.fn(async (_options: unknown) => {}),
		setPositionState: vi.fn(async (_options: unknown) => {}),
		setActionHandler: vi.fn((_options: unknown, _handler: unknown) => {}),
	};
}

describe('nativeMediaSessionTarget', () => {
	it('passes an action handler as the second argument, not inside the options', () => {
		const plugin = fakePlugin();
		const handler = vi.fn();

		nativeMediaSessionTarget(plugin).setActionHandler('nexttrack', handler);

		expect(plugin.setActionHandler).toHaveBeenCalledWith({ action: 'nexttrack' }, handler);
	});

	it('clears an action handler by passing null as the second argument', () => {
		const plugin = fakePlugin();

		nativeMediaSessionTarget(plugin).setActionHandler('play', null);

		expect(plugin.setActionHandler).toHaveBeenCalledWith({ action: 'play' }, null);
	});

	it('delivers a seek from the notification to the handler', () => {
		const plugin = fakePlugin();
		const handler = vi.fn();
		nativeMediaSessionTarget(plugin).setActionHandler('seekto', handler);

		const native = plugin.setActionHandler.mock.calls[0][1] as (d: unknown) => void;
		native({ action: 'seekto', seekTime: 42.5 });

		expect(handler).toHaveBeenCalledWith({ action: 'seekto', seekTime: 42.5 });
	});

	it('wraps the playback state in the options object the plugin reads', () => {
		const plugin = fakePlugin();

		nativeMediaSessionTarget(plugin).setPlaybackState('playing');

		expect(plugin.setPlaybackState).toHaveBeenCalledWith({ playbackState: 'playing' });
	});

	it('passes metadata and position state through', () => {
		const plugin = fakePlugin();
		const target = nativeMediaSessionTarget(plugin);
		const metadata = {
			title: 'Moment',
			artist: 'Coltrane',
			album: 'Blue Train',
			artwork: [{ src: 'data:image/jpeg;base64,anBlZw==' }],
		};

		target.setMetadata(metadata);
		target.setPositionState({ duration: 300, position: 12, playbackRate: 1 });

		expect(plugin.setMetadata).toHaveBeenCalledWith(metadata);
		expect(plugin.setPositionState).toHaveBeenCalledWith({
			duration: 300,
			position: 12,
			playbackRate: 1,
		});
	});

	it('swallows a rejected plugin call instead of leaving it unhandled', async () => {
		const plugin = fakePlugin();
		plugin.setMetadata.mockRejectedValue(new Error('bridge gone'));
		const unhandled = vi.fn();
		process.on('unhandledRejection', unhandled);

		nativeMediaSessionTarget(plugin).setMetadata({
			title: 't',
			artist: '',
			album: '',
			artwork: [],
		});
		await new Promise((resolve) => setTimeout(resolve, 0));

		process.off('unhandledRejection', unhandled);
		expect(unhandled).not.toHaveBeenCalled();
	});
});
