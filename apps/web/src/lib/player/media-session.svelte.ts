import { appNotificationPrompt } from '$lib/native/notification-permission';
import { useCoverUrl } from '$lib/offline/cover-url.svelte';
import { getOfflineStorage } from '$lib/offline/offline-storage';
import { resolveArtworkUrl } from '$lib/offline/resolve-artwork-url';
import { albumCover, albumCoverKey } from '$lib/offline/resolve-cover-url';
import { capacitorPlugin } from '$lib/platform';
import {
	browserMediaSessionTarget,
	nativeMediaSessionTarget,
	type MediaSessionPlugin,
} from './media-session-target';
import type { PlayerState } from './player.svelte';

/**
 * Publishes playback to the OS: lockscreen and notification metadata, transport
 * controls, and the scrubber position.
 *
 * In a browser this needs a secure context — over plain HTTP on a LAN address
 * `navigator.mediaSession` does not exist and this is a no-op.
 */
export function setupMediaSession(player: PlayerState, getAudio: () => HTMLAudioElement | null) {
	// The plugin is read off the global the shell injects, never imported, so
	// the browser bundle carries none of it.
	const plugin = capacitorPlugin<MediaSessionPlugin>('MediaSession');
	const target = plugin ? nativeMediaSessionTarget(plugin) : browserMediaSessionTarget();
	if (!target) return;

	const artwork = plugin ? useNativeArtwork(player) : useBrowserArtwork(player);

	$effect(() => {
		const track = player.currentTrack;
		if (!track) return;
		const src = artwork.forAlbum(track.album?.id ?? null);
		// Not resolved for this album yet: wait rather than show the old cover
		// under the new title.
		if (src === undefined) return;
		// Chrome picks artwork by size, so a single unsized entry is often ignored.
		// The plugin takes the first entry only, and one copy of a `data:` URL is
		// enough to send over the bridge.
		const sizes = plugin ? [undefined] : ['96x96', '256x256', '512x512'];
		const images = src ? sizes.map((size) => (size ? { src, sizes: size } : { src })) : [];

		target.setMetadata({
			title: track.title,
			artist: track.artist?.name ?? '',
			album: track.album?.title ?? '',
			artwork: images,
		});
	});

	// `none` with nothing loaded: in the app, `playing` or `paused` starts the
	// plugin's foreground service and its notification.
	$effect(() => {
		target.setPlaybackState(
			!player.currentTrack ? 'none' : player.isPlaying ? 'playing' : 'paused',
		);
	});

	if (plugin) {
		const onPlaybackStarted = appNotificationPrompt();
		$effect(() => {
			if (player.isPlaying) onPlaybackStarted();
		});
	}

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

/**
 * The artwork for an album, as `forAlbum(albumId)`: a URL, `null` for none, or
 * `undefined` while it is still being resolved for that album.
 */
interface Artwork {
	forAlbum(albumId: string | null): string | null | undefined;
}

/**
 * In the app the plugin loads artwork natively and cannot read a `blob:` URL,
 * so a stored cover goes as a `data:` URL; any other cover as the server's URL,
 * carrying the media token.
 */
function useNativeArtwork(player: PlayerState): Artwork {
	const { store } = getOfflineStorage();
	let resolved = $state<{ albumId: string; url: string | null } | null>(null);

	// Primitives, so a new track object on the same album does not resolve again.
	const albumId = $derived(player.currentTrack?.album?.id ?? null);
	const remoteUrl = $derived(player.currentTrack?.album?.coverUrl ?? null);

	$effect(() => {
		const id = albumId;
		if (id === null) return;
		let stale = false;
		void resolveArtworkUrl({ key: albumCoverKey(id), remoteUrl }, store).then((url) => {
			if (!stale) resolved = { albumId: id, url };
		});
		return () => {
			stale = true;
		};
	});

	return {
		forAlbum: (id) => {
			if (id === null) return null;
			return resolved?.albumId === id ? resolved.url : undefined;
		},
	};
}

/** In a browser the stored cover's object URL works as it does on the page. */
function useBrowserArtwork(player: PlayerState): Artwork {
	const cover = useCoverUrl(() => albumCover(player.currentTrack?.album));
	return { forAlbum: () => cover.url };
}
