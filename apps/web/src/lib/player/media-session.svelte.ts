import { mediaUrl } from '$lib/config';
import { useCoverUrl } from '$lib/offline/cover-url.svelte';
import { albumCover } from '$lib/offline/resolve-cover-url';
import type { PlayerState } from './player.svelte';

/**
 * A subset of the Media Session API, satisfied either by the browser's own
 * `navigator.mediaSession` or by a Capacitor plugin that bridges to Android's
 * native MediaSession.
 *
 * Both are needed because Android System WebView, unlike Chrome, does NOT
 * surface `navigator.mediaSession` to the OS — a packaged app gets no
 * lockscreen or notification controls from the web API alone.
 */
interface MediaSessionTarget {
	setMetadata(metadata: {
		title: string;
		artist: string;
		album: string;
		artwork: Array<{ src: string; sizes?: string }>;
	}): void;
	setPlaybackState(state: 'none' | 'paused' | 'playing'): void;
	setPositionState(state: { duration: number; position: number; playbackRate: number }): void;
	setActionHandler(action: MediaSessionAction, handler: MediaSessionActionHandler | null): void;
}

/**
 * The Capacitor plugin, if we're running inside the native shell. Read off the
 * injected global rather than importing the package, so the web build carries
 * no native dependency and the browser path stays untouched.
 */
interface CapacitorMediaSessionPlugin {
	setMetadata(options: unknown): void;
	setPlaybackState(options: { playbackState: 'none' | 'paused' | 'playing' }): void;
	setPositionState(options: unknown): void;
	// Two arguments, not one: a function cannot cross the Capacitor bridge as a
	// serialized option, so the handler has to be passed separately as a
	// callback. Folding it into the options object silently drops it, and the
	// notification then renders metadata with no transport buttons.
	setActionHandler(
		options: { action: MediaSessionAction },
		handler: ((details: { action: string; seekTime?: number | null }) => void) | null,
	): void;
}

function capacitorTarget(): MediaSessionTarget | null {
	const plugin = (
		globalThis as unknown as {
			Capacitor?: { Plugins?: { MediaSession?: CapacitorMediaSessionPlugin } };
		}
	).Capacitor?.Plugins?.MediaSession;
	if (!plugin) return null;

	return {
		setMetadata: (metadata) => plugin.setMetadata(metadata),
		setPlaybackState: (playbackState) => plugin.setPlaybackState({ playbackState }),
		setPositionState: (state) => plugin.setPositionState(state),
		setActionHandler: (action, handler) =>
			plugin.setActionHandler(
				{ action },
				handler as ((details: { action: string; seekTime?: number | null }) => void) | null,
			),
	};
}

function browserTarget(): MediaSessionTarget | null {
	if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return null;
	const session = navigator.mediaSession;

	return {
		setMetadata: (metadata) => (session.metadata = new MediaMetadata(metadata)),
		setPlaybackState: (state) => (session.playbackState = state),
		setPositionState: (state) => session.setPositionState(state),
		setActionHandler: (action, handler) => session.setActionHandler(action, handler),
	};
}

/**
 * Publishes playback to the OS: lockscreen and notification metadata, transport
 * controls, and the scrubber position.
 *
 * In a browser this needs a secure context — over plain HTTP on a LAN address
 * `navigator.mediaSession` does not exist and this is a no-op.
 */
export function setupMediaSession(player: PlayerState, getAudio: () => HTMLAudioElement | null) {
	const native = capacitorTarget();
	const target = native ?? browserTarget();
	if (!target) return;

	// A stored cover is a `blob:` URL, which only the WebView can read: the native
	// plugin fetches artwork itself, so it keeps the server's URL.
	const cover = useCoverUrl(() => (native ? null : albumCover(player.currentTrack?.album)));

	$effect(() => {
		const track = player.currentTrack;
		if (!track) {
			target.setPlaybackState('none');
			return;
		}

		const src = native ? mediaUrl(track.album?.coverUrl) : cover.url;
		// Chrome picks artwork by size, so a single unsized entry is often ignored.
		const artwork = src ? ['96x96', '256x256', '512x512'].map((sizes) => ({ src, sizes })) : [];

		target.setMetadata({
			title: track.title,
			artist: track.artist?.name ?? '',
			album: track.album?.title ?? '',
			artwork,
		});
	});

	$effect(() => {
		target.setPlaybackState(player.isPlaying ? 'playing' : 'paused');
	});

	$effect(() => {
		const duration = player.duration;
		const position = player.currentTime;
		if (!Number.isFinite(duration) || duration <= 0) return;
		try {
			target.setPositionState({
				duration,
				position: Math.min(Math.max(position, 0), duration),
				playbackRate: 1,
			});
		} catch {
			// Throws if position/duration disagree mid-seek; the next tick corrects it.
		}
	});

	$effect(() => {
		const seekBy = (delta: number) => {
			const el = getAudio();
			if (!el) return;
			const max = Number.isFinite(el.duration) ? el.duration : el.currentTime + delta;
			el.currentTime = Math.min(Math.max(el.currentTime + delta, 0), max);
		};

		const handlers: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
			['play', () => (player.isPlaying = true)],
			['pause', () => (player.isPlaying = false)],
			['stop', () => (player.isPlaying = false)],
			['previoustrack', () => player.prev()],
			['nexttrack', () => player.next()],
			[
				'seekto',
				(details) => {
					const el = getAudio();
					if (el && typeof details.seekTime === 'number') el.currentTime = details.seekTime;
				},
			],
			['seekbackward', (details) => seekBy(-(details.seekOffset ?? 10))],
			['seekforward', (details) => seekBy(details.seekOffset ?? 10)],
		];

		for (const [action, handler] of handlers) {
			try {
				target.setActionHandler(action, handler);
			} catch {
				// Older browsers reject actions they don't implement.
			}
		}

		return () => {
			for (const [action] of handlers) {
				try {
					target.setActionHandler(action, null);
				} catch {
					// Ignore: nothing to clear if it was never accepted.
				}
			}
		};
	});
}
