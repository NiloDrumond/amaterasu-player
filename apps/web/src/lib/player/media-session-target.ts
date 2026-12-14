/**
 * A subset of the Media Session API, satisfied either by the browser's own
 * `navigator.mediaSession` or by the native plugin in the app.
 *
 * Both are needed because Android System WebView, unlike Chrome, does NOT
 * surface `navigator.mediaSession` to the OS: the app gets no lockscreen or
 * notification controls from the web API alone.
 */
export interface MediaSessionTarget {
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

type NativeActionHandler = (details: { action: string; seekTime?: number | null }) => void;

/**
 * The subset of `@capgo/capacitor-media-session` used here, as the shell
 * injects it: promise methods, and `setActionHandler` as a callback method.
 */
export interface MediaSessionPlugin {
	setMetadata(options: unknown): Promise<unknown> | unknown;
	setPlaybackState(options: {
		playbackState: 'none' | 'paused' | 'playing';
	}): Promise<unknown> | unknown;
	setPositionState(options: unknown): Promise<unknown> | unknown;
	// Two arguments, not one: a function cannot cross the Capacitor bridge as a
	// serialized option, so the handler goes separately, as a callback. Folding
	// it into the options object silently drops it, and the notification then
	// shows metadata with no transport buttons. A null handler clears it.
	setActionHandler(
		options: { action: MediaSessionAction },
		handler: NativeActionHandler | null,
	): unknown;
}

/** Nothing waits on the plugin: a failed call is retried by the next update. */
function settle(result: unknown): void {
	if (result instanceof Promise) result.catch(() => {});
}

export function nativeMediaSessionTarget(plugin: MediaSessionPlugin): MediaSessionTarget {
	return {
		setMetadata: (metadata) => settle(plugin.setMetadata(metadata)),
		setPlaybackState: (playbackState) => settle(plugin.setPlaybackState({ playbackState })),
		setPositionState: (state) => settle(plugin.setPositionState(state)),
		setActionHandler: (action, handler) =>
			settle(plugin.setActionHandler({ action }, handler as NativeActionHandler | null)),
	};
}

export function browserMediaSessionTarget(): MediaSessionTarget | null {
	if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return null;
	const session = navigator.mediaSession;

	return {
		setMetadata: (metadata) => (session.metadata = new MediaMetadata(metadata)),
		setPlaybackState: (state) => (session.playbackState = state),
		setPositionState: (state) => session.setPositionState(state),
		setActionHandler: (action, handler) => session.setActionHandler(action, handler),
	};
}
