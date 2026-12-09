import type { TrackResponse } from '$lib/bindings/response/track/track-response';
import { isCrossOriginMode } from '$lib/config';
import { mediaTokens } from '$lib/services/media-token';
import { scrobbleTrack } from '$lib/services/track-service';
import { getOfflineStorage } from '$lib/offline/offline-storage';
import {
	remoteStreamUrl,
	resolveStreamUrl,
	type ResolvedUrl,
} from '$lib/offline/resolve-stream-url';
import type { Play } from '$lib/state/outbox';
import { shuffle } from '$lib/utils/shuffle';
import { getContext, onDestroy, setContext } from 'svelte';

export type RepeatMode = 'off' | 'all' | 'one';

export type PlaybackFailure = 'ignored' | 'retried' | 'skipped' | 'stopped';

const PLAYER_KEY = Symbol.for('amaterasu-player');

export interface PlaybackContext {
	albumId?: string | null;
	playlistId?: string | null;
}

export interface QueueItem {
	track: TrackResponse;
	origin: PlaybackContext;
}

export interface PlayerSnapshot {
	queue: QueueItem[];
	originalQueue: QueueItem[] | null;
	index: number;
	shuffleEnabled: boolean;
	repeatMode: RepeatMode;
}

// Scrobble threshold: >50% of track duration OR >4 minutes, whichever comes first.
const SCROBBLE_MIN_FRACTION = 0.5;
const SCROBBLE_MIN_SECONDS = 240;

const VISUALIZER_BARS = 5;
// Frequency bins to sample for the visualizer. fftSize=64 => 32 bins; the top
// bins are usually silent, so we restrict to the low/mid range.
const VISUALIZER_BIN_START = 1;
const VISUALIZER_BIN_END = 20;
const VISUALIZER_DECAY = 0.85;

export type StreamUrlResolver = (track: TrackResponse) => Promise<ResolvedUrl>;

/** Records a play. The protected shell passes the Outbox's, so a play with no server waits. */
export type Scrobbler = (play: Play) => Promise<void> | void;

/** Mints a new media token, whatever the one held looks like. Null when none can be had. */
export type MediaTokenRefresher = () => Promise<string | null>;

/** Sends the play once and forgets it, for a player built outside the shell. */
const sendScrobble: Scrobbler = async ({ trackId, contextAlbumId, contextPlaylistId }) => {
	await scrobbleTrack(fetch, trackId, { contextAlbumId, contextPlaylistId });
};

/**
 * Reaches for the offline stores inside the call, never at construction:
 * `PlayerState` is built under node by the unit tests, where there is no
 * IndexedDB, OPFS or object URL. A rejection streams, as any resolver's does.
 */
function resolveFromOfflineStorage(track: TrackResponse): Promise<ResolvedUrl> {
	const { store, blobs } = getOfflineStorage();
	return resolveStreamUrl(track, store, blobs);
}

function toItems(tracks: TrackResponse[], origin: PlaybackContext): QueueItem[] {
	return tracks.map((track) => ({ track, origin }));
}

export class PlayerState {
	queue = $state<QueueItem[]>([]);
	index = $state(0);
	isPlaying = $state(false);
	currentTime = $state(0);
	duration = $state(0);
	volume = $state(1);
	previousVolume = $state(1);
	queueOpen = $state(false);
	focusedOpen = $state(false);
	shuffleEnabled = $state(false);
	repeatMode = $state<RepeatMode>('off');
	stopAfterCurrent = $state(false);
	levels = $state<number[]>(new Array(VISUALIZER_BARS).fill(0));

	private scrobbledTrackKey: string | null = null;
	private originalQueue = $state<QueueItem[] | null>(null);
	private audioCtx: AudioContext | null = null;
	private analyser: AnalyserNode | null = null;
	private freqBuffer: Uint8Array<ArrayBuffer> | null = null;
	private rafId: number | null = null;
	private resolve: StreamUrlResolver;
	private scrobble: Scrobbler;
	/** The track `streamUrl` was resolved for, or is resolving for. */
	private urlTrackId: string | null = null;
	/** Bumped per track change, so a late resolution can tell it is stale. */
	private resolution = 0;
	/** The object URL in `streamUrl`, when it is one this player must revoke. */
	private ownedUrl: string | null = null;
	/** Tracks failed since one last played; bounds skipping round a repeating queue. */
	private failuresInARow = 0;
	private refreshMediaToken: MediaTokenRefresher;
	/** Whether the current track has had its one retry with a fresh media token. */
	private retriedWithFreshToken = false;
	/** Where to seek once the element has loaded a retried URL. */
	private resumePosition: number | null = null;

	currentItem = $derived<QueueItem | null>(this.queue[this.index] ?? null);
	currentTrack = $derived<TrackResponse | null>(this.currentItem?.track ?? null);
	currentOrigin = $derived<PlaybackContext>(this.currentItem?.origin ?? {});
	/**
	 * Resolved, not derived: local bytes when the track is downloaded, the
	 * server's stream otherwise. Null while the current track is resolving.
	 */
	streamUrl = $state<string | null>(null);
	hasNext = $derived(
		this.index < this.queue.length - 1 || (this.repeatMode === 'all' && this.queue.length > 0),
	);
	hasPrev = $derived(this.index > 0);

	constructor(
		resolve: StreamUrlResolver = resolveFromOfflineStorage,
		scrobble: Scrobbler = sendScrobble,
		refreshMediaToken: MediaTokenRefresher = () => mediaTokens.renew(),
	) {
		this.resolve = resolve;
		this.scrobble = scrobble;
		this.refreshMediaToken = refreshMediaToken;
	}

	/**
	 * Runs after anything that can change the current track. Assigning `src`
	 * restarts the element, so the URL is assigned once per track change, after
	 * resolution, and never swapped later.
	 */
	private async resolveCurrentUrl() {
		const track = this.currentTrack;
		const trackId = track?.id ?? null;
		// Keyed on the track, not the URL: a local resolution mints a new object
		// URL every time, so comparing URLs would reassign the same bytes.
		if (trackId === this.urlTrackId) return;
		this.urlTrackId = trackId;
		this.retriedWithFreshToken = false;
		this.resumePosition = null;
		await this.loadUrl(track);
	}

	/** Resolves `track` into `streamUrl`, replacing whatever URL is there. */
	private async loadUrl(track: TrackResponse | null) {
		const resolution = ++this.resolution;
		this.releaseUrl();
		if (!track) return;
		const resolved = await this.resolve(track).catch(
			(): ResolvedUrl => ({ url: remoteStreamUrl(track.id), isLocal: false }),
		);
		if (resolution !== this.resolution) {
			// The track changed while this one resolved; a newer resolution owns
			// `streamUrl`. Drop this URL, and free it if it was ours to free.
			if (resolved.isLocal) URL.revokeObjectURL(resolved.url);
			return;
		}
		this.streamUrl = resolved.url;
		if (resolved.isLocal) this.ownedUrl = resolved.url;
	}

	/** Frees the object URL this player holds. Called when its component unmounts. */
	destroy() {
		// Bumping the resolution also drops, and revokes, one still in flight.
		this.resolution++;
		this.urlTrackId = null;
		this.releaseUrl();
	}

	/** Clears `streamUrl`, revoking it only if this player created it. */
	private releaseUrl() {
		if (this.ownedUrl) URL.revokeObjectURL(this.ownedUrl);
		this.ownedUrl = null;
		this.streamUrl = null;
	}

	playQueue(tracks: TrackResponse[], startIndex: number, origin: PlaybackContext = {}) {
		if (tracks.length === 0) return;
		const idx = Math.max(0, Math.min(startIndex, tracks.length - 1));
		const items = toItems(tracks, origin);
		if (this.shuffleEnabled) {
			this.originalQueue = [...items];
			const before = items.slice(0, idx);
			const current = items[idx];
			const after = shuffle(items.slice(idx + 1));
			this.queue = [...before, current, ...after];
		} else {
			this.originalQueue = null;
			this.queue = items;
		}
		this.index = idx;
		this.currentTime = 0;
		this.isPlaying = true;
		this.stopAfterCurrent = false;
		this.resetScrobble();
		void this.resolveCurrentUrl();
	}

	toggle() {
		if (!this.currentTrack) return;
		this.isPlaying = !this.isPlaying;
	}

	next() {
		if (this.index < this.queue.length - 1) {
			this.index += 1;
			this.currentTime = 0;
			this.isPlaying = true;
			this.resetScrobble();
		} else if (this.repeatMode === 'all' && this.queue.length > 0) {
			this.index = 0;
			this.currentTime = 0;
			this.isPlaying = true;
			this.resetScrobble();
		} else {
			this.isPlaying = false;
		}
		void this.resolveCurrentUrl();
	}

	prev() {
		if (this.hasPrev) {
			this.index -= 1;
			this.currentTime = 0;
			this.isPlaying = true;
			this.resetScrobble();
		}
		void this.resolveCurrentUrl();
	}

	onEnded() {
		if (this.stopAfterCurrent) {
			this.stopAfterCurrent = false;
			this.isPlaying = false;
			this.currentTime = 0;
			return;
		}
		if (this.repeatMode === 'one') {
			this.currentTime = 0;
			this.isPlaying = true;
			this.resetScrobble();
			return;
		}
		this.next();
	}

	onPlaybackStarted() {
		this.failuresInARow = 0;
		// The URL plays, so its token was good: a later expiry on this track,
		// say after it started on a stale token, earns a retry of its own.
		this.retriedWithFreshToken = false;
	}

	/**
	 * The element gave up on the current track, as an undownloaded one does
	 * offline. Moves on, so a mixed queue reaches its next playable track, and
	 * stops once there is nothing left to try. Repeat one skips too: it would
	 * only fail the same way again.
	 *
	 * A media token can run out while the track sits paused too, so that one
	 * is retried whether playing or not; any other failure while paused is
	 * left for the next play.
	 *
	 * Whether the track was playing is read on entry: a failing element pauses
	 * itself right after its error event, and the bar mirrors that pause into
	 * `isPlaying` while the fresh token is minted. That pause is the failure,
	 * not the listener's, so a retried track goes on playing.
	 */
	async onPlaybackError(): Promise<PlaybackFailure> {
		const wasPlaying = this.isPlaying;
		if (this.mayBeExpiredToken()) {
			const retry = await this.retryWithFreshToken();
			if (retry === 'retried') this.isPlaying = wasPlaying;
			if (retry !== 'no-token') return retry;
		}
		if (!wasPlaying) return 'ignored';
		this.failuresInARow += 1;
		if (this.stopAfterCurrent || !this.hasNext || this.failuresInARow >= this.queue.length) {
			this.stopAfterCurrent = false;
			this.isPlaying = false;
			this.failuresInARow = 0;
			return 'stopped';
		}
		this.next();
		return 'skipped';
	}

	/**
	 * An element error cannot show the status, so in cross-origin mode any
	 * failure of a remote URL may be its media token running out. Local bytes
	 * and the web deployment carry no token.
	 */
	private mayBeExpiredToken(): boolean {
		return (
			isCrossOriginMode() &&
			!this.retriedWithFreshToken &&
			this.streamUrl !== null &&
			this.ownedUrl === null
		);
	}

	/**
	 * Resolves the current track again with a fresh token, to resume where it
	 * failed, playing or paused as it was. Reloads nothing when no fresh token
	 * can be had, as with the Server unreachable.
	 */
	private async retryWithFreshToken(): Promise<'retried' | 'ignored' | 'no-token'> {
		this.retriedWithFreshToken = true;
		const position = this.currentTime;
		const resolution = this.resolution;
		const token = await this.refreshMediaToken();
		// The listener moved on while the token was minted.
		if (resolution !== this.resolution) return 'ignored';
		if (token === null) return 'no-token';
		this.resumePosition = position;
		await this.loadUrl(this.currentTrack);
		return 'retried';
	}

	/**
	 * The position a retried URL should resume at, once its metadata has
	 * loaded. Answers it once.
	 */
	takeResumePosition(): number | null {
		const position = this.resumePosition;
		this.resumePosition = null;
		return position;
	}

	toggleShuffle() {
		if (!this.shuffleEnabled) {
			this.shuffleEnabled = true;
			if (this.queue.length === 0) return;
			this.originalQueue = [...this.queue];
			const before = this.queue.slice(0, this.index);
			const current = this.queue[this.index];
			const after = shuffle(this.queue.slice(this.index + 1));
			this.queue = [...before, current, ...after];
		} else {
			this.shuffleEnabled = false;
			if (this.originalQueue && this.currentTrack) {
				const currentId = this.currentTrack.id;
				const restored = this.originalQueue;
				const found = restored.findIndex((item) => item.track.id === currentId);
				this.queue = restored;
				if (found !== -1) this.index = found;
			}
			this.originalQueue = null;
		}
		void this.resolveCurrentUrl();
	}

	cycleRepeatMode() {
		this.repeatMode = this.repeatMode === 'off' ? 'all' : this.repeatMode === 'all' ? 'one' : 'off';
	}

	snapshot(): PlayerSnapshot {
		return {
			queue: this.queue,
			originalQueue: this.originalQueue,
			index: this.index,
			shuffleEnabled: this.shuffleEnabled,
			repeatMode: this.repeatMode,
		};
	}

	restore(state: PlayerSnapshot) {
		if (state.queue.length === 0) return;
		this.queue = state.queue;
		this.originalQueue = state.originalQueue;
		this.index = Math.max(0, Math.min(state.index, state.queue.length - 1));
		this.shuffleEnabled = state.shuffleEnabled;
		this.repeatMode = state.repeatMode;
		this.isPlaying = false;
		this.currentTime = 0;
		this.stopAfterCurrent = false;
		this.resetScrobble();
		void this.resolveCurrentUrl();
	}

	toggleStopAfterCurrent() {
		this.stopAfterCurrent = !this.stopAfterCurrent;
	}

	/** Clamps to 0..1 and remembers the last audible level for unmuting. */
	setVolume(value: number) {
		const clamped = Math.min(1, Math.max(0, value));
		this.volume = +clamped.toFixed(2);
		if (this.volume > 0) this.previousVolume = this.volume;
	}

	adjustVolume(delta: number) {
		this.setVolume(this.volume + delta);
	}

	toggleMute() {
		if (this.volume > 0) {
			this.previousVolume = this.volume;
			this.volume = 0;
		} else {
			this.volume = this.previousVolume || 1;
		}
	}

	toggleQueue() {
		this.queueOpen = !this.queueOpen;
		// The queue and the full-screen view are mutually exclusive surfaces. On a
		// phone the queue is only reachable from the full-screen player, so
		// without this it opened on top of it — leaving the player bar hidden
		// behind both and the transport unreachable.
		if (this.queueOpen) this.focusedOpen = false;
	}

	openFocused() {
		this.focusedOpen = true;
		// The mirror of toggleQueue's guard above. The drawer renders at a higher
		// z-index than the full-screen view, so reopening the view underneath an
		// open queue left a panel covering it and a dead strip along the bottom
		// where the player bar was hidden behind both.
		this.queueOpen = false;
	}

	closeFocused() {
		this.focusedOpen = false;
	}

	// Delegates rather than flipping the flag, so the keyboard shortcut that
	// calls this inherits the mutual exclusion instead of bypassing it.
	toggleFocused() {
		if (this.focusedOpen) this.closeFocused();
		else this.openFocused();
	}

	jumpTo(i: number) {
		if (i < 0 || i >= this.queue.length) return;
		this.index = i;
		this.currentTime = 0;
		this.isPlaying = true;
		this.resetScrobble();
		void this.resolveCurrentUrl();
	}

	removeAt(i: number) {
		if (i < 0 || i >= this.queue.length) return;
		const wasCurrent = i === this.index;
		this.queue = [...this.queue.slice(0, i), ...this.queue.slice(i + 1)];
		if (i < this.index) this.index -= 1;
		if (wasCurrent) {
			if (this.queue.length === 0) {
				this.isPlaying = false;
				this.index = 0;
			} else if (this.index >= this.queue.length) {
				this.index = this.queue.length - 1;
				this.isPlaying = false;
			}
			this.currentTime = 0;
			this.resetScrobble();
		}
		void this.resolveCurrentUrl();
	}

	reorder(from: number, to: number) {
		if (from === to || from < 0 || from >= this.queue.length) return;
		const currentId = this.currentTrack?.id;
		const next = [...this.queue];
		const [item] = next.splice(from, 1);
		const insertAt = Math.max(0, Math.min(to, next.length));
		next.splice(insertAt, 0, item);
		this.queue = next;
		if (currentId) {
			const found = next.findIndex((it) => it.track.id === currentId);
			if (found !== -1) this.index = found;
		}
		void this.resolveCurrentUrl();
	}

	playNext(tracks: TrackResponse[], origin: PlaybackContext = {}) {
		if (tracks.length === 0) return;
		const insertAt = this.index + 1;
		const items = toItems(tracks, origin);
		this.queue = [...this.queue.slice(0, insertAt), ...items, ...this.queue.slice(insertAt)];
		void this.resolveCurrentUrl();
	}

	playLater(tracks: TrackResponse[], origin: PlaybackContext = {}) {
		if (tracks.length === 0) return;
		this.queue = [...this.queue, ...toItems(tracks, origin)];
		void this.resolveCurrentUrl();
	}

	/**
	 * Called on each timeupdate while playing. Scrobbles once per track play when
	 * the listener has crossed >50% of duration or >4 minutes.
	 */
	maybeScrobble() {
		const item = this.currentItem;
		if (!item) return;
		const playKey = `${item.track.id}:${this.index}`;
		if (this.scrobbledTrackKey === playKey) return;

		const durationSec = item.track.durationMs / 1000;
		const halfway = durationSec > 0 && this.currentTime >= durationSec * SCROBBLE_MIN_FRACTION;
		const longEnough = this.currentTime >= SCROBBLE_MIN_SECONDS;
		if (!halfway && !longEnough) return;

		this.scrobbledTrackKey = playKey;
		void this.scrobble({
			trackId: item.track.id,
			contextAlbumId: item.origin.albumId ?? null,
			contextPlaylistId: item.origin.playlistId ?? null,
		});
	}

	private resetScrobble() {
		this.scrobbledTrackKey = null;
	}

	attachAudio(el: HTMLAudioElement) {
		if (this.audioCtx) return;
		const Ctor =
			window.AudioContext ??
			(window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
		if (!Ctor) return;
		this.audioCtx = new Ctor();
		const source = this.audioCtx.createMediaElementSource(el);
		const analyser = this.audioCtx.createAnalyser();
		analyser.fftSize = 64;
		analyser.smoothingTimeConstant = 0.7;
		source.connect(analyser);
		analyser.connect(this.audioCtx.destination);
		this.analyser = analyser;
		this.freqBuffer = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
		this.startVisualizerLoop();
	}

	resumeAudioContext() {
		if (this.audioCtx && this.audioCtx.state === 'suspended') {
			void this.audioCtx.resume();
		}
	}

	private startVisualizerLoop() {
		if (this.rafId !== null) return;
		const tick = () => {
			this.tickVisualizer();
			this.rafId = requestAnimationFrame(tick);
		};
		this.rafId = requestAnimationFrame(tick);
	}

	private tickVisualizer() {
		const analyser = this.analyser;
		const buffer = this.freqBuffer;
		if (!analyser || !buffer) return;

		if (this.isPlaying) {
			analyser.getByteFrequencyData(buffer);
			const range = VISUALIZER_BIN_END - VISUALIZER_BIN_START;
			const binsPerBar = range / VISUALIZER_BARS;
			const next = new Array<number>(VISUALIZER_BARS);
			for (let bar = 0; bar < VISUALIZER_BARS; bar++) {
				const start = VISUALIZER_BIN_START + Math.floor(bar * binsPerBar);
				const end = VISUALIZER_BIN_START + Math.floor((bar + 1) * binsPerBar);
				let sum = 0;
				for (let i = start; i < end; i++) sum += buffer[i];
				next[bar] = sum / (end - start) / 255;
			}
			this.levels = next;
		} else {
			// Ease bars to zero when paused; stop assigning once we're already at rest.
			const current = this.levels;
			if (current.some((v) => v > 0.001)) {
				this.levels = current.map((v) => v * VISUALIZER_DECAY);
			} else if (current.some((v) => v !== 0)) {
				this.levels = new Array(VISUALIZER_BARS).fill(0);
			}
		}
	}
}

export function setPlayer(scrobble?: Scrobbler): PlayerState {
	const player = new PlayerState(undefined, scrobble);
	onDestroy(() => player.destroy());
	return setContext(PLAYER_KEY, player);
}

export function getPlayer(): PlayerState {
	return getContext(PLAYER_KEY);
}
