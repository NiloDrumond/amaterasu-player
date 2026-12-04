import type { ScrobbleParams } from '$lib/bindings/request/track/scrobble-params';
import { getContext, setContext } from 'svelte';
import type { OfflineStore } from '$lib/offline/offline-store';
import type { StoredOutboxEntry } from '$lib/offline/records';
import type { ConnectivitySource } from './connectivity.svelte';
import type { Timer, VisibilitySource } from './session-recheck';

/** A play that crossed the scrobble threshold. */
export interface Play {
	trackId: string;
	contextAlbumId: string | null;
	contextPlaylistId: string | null;
}

/** How a favourite change was answered. */
export interface FavoriteAnswer {
	/** Null if it never answered. */
	status: number | null;
	/** The message to show, null on success. */
	error: string | null;
}

/** The favourite overrides shared by every heart on the page. */
export interface FavoriteOverrides {
	set(trackId: string, favorite: boolean): void;
	clear(trackId: string): void;
	/** Forgets every override, such as another account's. */
	clearAll(): void;
}

export interface OutboxOptions {
	connectivity: ConnectivitySource;
	visibility: VisibilitySource;
	timer: Timer;
	store: Pick<OfflineStore, 'addOutboxEntry' | 'listOutbox' | 'deleteOutboxEntry'>;
	/** Sends a scrobble. Answers its status, null if it never answered. */
	scrobble: (trackId: string, params: ScrobbleParams) => Promise<number | null>;
	/** Favourites a track, or unfavourites it when `favorite` is false. */
	favorite: (trackId: string, favorite: boolean) => Promise<FavoriteAnswer>;
	overrides: FavoriteOverrides;
	log: (message: string, context: Record<string, unknown>) => void;
	now: () => Date;
	/** A new UUID for a play. */
	newId: () => string;
}

const REPLAY_INTERVAL_MS = 30_000;

/**
 * Keeps the plays and favourite changes that got no response and sends them
 * once the server can be reached. Each entry belongs to the account that made
 * it, and only that account's session sends it.
 *
 * Shaped like `SessionRecheck` but separate from it: that one runs only while
 * the session is stale, and a server that goes down mid-session never makes it
 * stale. A replay starts on launch (`setAccount`), on a connectivity transition
 * to online, when the tab becomes visible, and every 30 seconds while the tab
 * is visible. Every trigger but launch does nothing unless entries wait for the
 * current account, and the timer runs only while they do.
 *
 * One replay runs at a time, and a trigger during one is ignored.
 */
export class Outbox {
	#options: OutboxOptions;
	#account: string | null = null;
	/** Whether entries are known to wait for the current account. */
	#waiting = false;
	#visible = false;
	#started = false;
	#stopTimer: (() => void) | null = null;
	#running: Promise<void> | null = null;
	/** Whether the next replay is a launch, which shows the waiting changes first. */
	#launching = false;

	constructor(options: OutboxOptions) {
		this.#options = options;
	}

	/** Starts listening for triggers. Returns the teardown. */
	start(): () => void {
		const { connectivity, visibility } = this.#options;
		this.#started = true;
		this.#visible = visibility.isVisible();
		this.#syncTimer();

		const stopVisibility = visibility.subscribe((visible) => {
			this.#visible = visible;
			this.#syncTimer();
			if (visible) this.#trigger();
		});

		// Only a transition counts. A server down on a LAN never reports one,
		// which is what the timer is for.
		let wasOnline = connectivity.isOnline();
		const stopConnectivity = connectivity.subscribe((online) => {
			if (online && !wasOnline) this.#trigger();
			wasOnline = online;
		});

		return () => {
			this.#started = false;
			this.#syncTimer();
			stopVisibility();
			stopConnectivity();
		};
	}

	/**
	 * Tells it whose session this is, null once there is none. A new account is
	 * a launch: its entries are replayed straight away. Entries stay on the
	 * device whoever signs in or out.
	 */
	setAccount(account: string | null): void {
		if (account === this.#account) return;
		this.#account = account;
		// Overrides outlive a sign-out without a reload, and the next account's
		// hearts must not show the last one's changes.
		this.#options.overrides.clearAll();
		this.#launching = true;
		this.#setWaiting(false);
		void this.replay();
	}

	/**
	 * Sends a play live, with its client id and no `playedAt`, so the server's
	 * clock stamps it. Queues it only when it gets no response: any answer at
	 * all means the server is there, and a failure is handled as it always was.
	 */
	async scrobble(play: Play): Promise<void> {
		const { trackId, contextAlbumId, contextPlaylistId } = play;
		const clientPlayId = this.#options.newId();
		const playedAt = this.#options.now().toISOString();
		const account = this.#account;
		const status = await this.#options.scrobble(trackId, {
			contextAlbumId,
			contextPlaylistId,
			clientPlayId,
		});
		if (status !== null || account === null) return;
		try {
			await this.#options.store.addOutboxEntry({
				kind: 'scrobble',
				account,
				trackId,
				clientPlayId,
				playedAt,
				contextAlbumId,
				contextPlaylistId,
			});
		} catch (error) {
			this.#options.log('Outbox entry could not be stored', { trackId, error: String(error) });
			return;
		}
		if (account === this.#account) this.#setWaiting(true);
	}

	/**
	 * Favourites or unfavourites a track, showing the change straight away. A
	 * change with no response keeps it and waits in the Outbox. Answers the
	 * error to show, null when there is none.
	 */
	async favorite(trackId: string, favorite: boolean): Promise<string | null> {
		const { overrides } = this.#options;
		const account = this.#account;
		overrides.set(trackId, favorite);
		const { status, error } = await this.#options.favorite(trackId, favorite);
		if (status === null && account !== null) {
			if (await this.#queueFavorite(account, trackId, favorite)) return null;
		} else if (error === null) {
			// Sent, so a change still waiting for this track is out of date.
			if (account !== null) await this.#dropFavorite(account, trackId);
			return null;
		}
		overrides.clear(trackId);
		return error;
	}

	/**
	 * Queues a favourite change in place of any waiting for the same track.
	 * Answers whether the store took it.
	 */
	async #queueFavorite(account: string, trackId: string, favorite: boolean): Promise<boolean> {
		const stored = await this.#storing(trackId, async () => {
			await this.#deleteFavorites(account, trackId);
			await this.#options.store.addOutboxEntry({ kind: 'favorite', account, trackId, favorite });
		});
		if (stored && account === this.#account) this.#setWaiting(true);
		return stored;
	}

	/** Drops the account's waiting change for a track, now out of date. */
	async #dropFavorite(account: string, trackId: string): Promise<void> {
		await this.#storing(trackId, () => this.#deleteFavorites(account, trackId));
	}

	async #deleteFavorites(account: string, trackId: string): Promise<void> {
		const { store } = this.#options;
		for (const entry of await store.listOutbox(account)) {
			if (entry.kind === 'favorite' && entry.trackId === trackId) {
				await store.deleteOutboxEntry(entry.id);
			}
		}
	}

	/** Runs a store write, logging a failure. Answers whether it succeeded. */
	async #storing(trackId: string, write: () => Promise<void>): Promise<boolean> {
		try {
			await write();
			return true;
		} catch (error) {
			this.#options.log('Outbox entry could not be stored', { trackId, error: String(error) });
			return false;
		}
	}

	/**
	 * Sends the current account's entries, oldest first. Resolves when the
	 * replay is done; during one, resolves with that one instead of starting
	 * another.
	 */
	replay(): Promise<void> {
		if (this.#running) return this.#running;
		const account = this.#account;
		const launch = this.#launching;
		this.#launching = false;
		this.#running = this.#replay(account, launch).finally(() => {
			this.#running = null;
			// The account changed during this replay, and its launch was ignored.
			if (this.#account !== account) void this.replay();
		});
		return this.#running;
	}

	#trigger(): void {
		if (this.#waiting) void this.replay();
	}

	async #replay(account: string | null, launch: boolean): Promise<void> {
		if (account === null) return;
		const { store } = this.#options;
		try {
			const entries = await store.listOutbox(account);
			// Overrides live in memory, so a launch shows the waiting changes again.
			// Only a launch: later, a live toggle may have moved the heart on.
			if (launch) {
				for (const entry of entries) {
					if (entry.kind === 'favorite') this.#options.overrides.set(entry.trackId, entry.favorite);
				}
			}
			for (const entry of entries) {
				// An entry is sent only by its own account's session.
				if (this.#account !== account) break;
				// A live toggle replaces or drops a waiting favourite change while this
				// replay runs, and sending the snapshot would undo it on the server.
				if (entry.kind === 'favorite' && !(await this.#stillWaiting(account, entry.id))) {
					continue;
				}
				const status = await this.#send(entry);
				const outcome = replayOutcome(status);
				if (outcome === 'keep') break;
				if (outcome === 'drop') {
					this.#options.log('Outbox entry rejected, dropped', {
						kind: entry.kind,
						trackId: entry.trackId,
						status,
					});
					// The server will never take it, so its heart goes back to the server's.
					if (entry.kind === 'favorite') this.#options.overrides.clear(entry.trackId);
				}
				await store.deleteOutboxEntry(entry.id);
			}
			if (this.#account === account) {
				this.#setWaiting((await store.listOutbox(account)).length > 0);
			}
		} catch (error) {
			// The store failed, not the server. Leave the entries and try again on
			// the next trigger.
			this.#options.log('Outbox replay failed', { error: String(error) });
		}
	}

	async #stillWaiting(account: string, id: number): Promise<boolean> {
		return (await this.#options.store.listOutbox(account)).some((entry) => entry.id === id);
	}

	/** Sends an entry as a replay. Answers its status, null if it never answered. */
	async #send(entry: StoredOutboxEntry): Promise<number | null> {
		if (entry.kind === 'favorite') {
			return (await this.#options.favorite(entry.trackId, entry.favorite)).status;
		}
		const { trackId, clientPlayId, playedAt, contextAlbumId, contextPlaylistId } = entry;
		return this.#options.scrobble(trackId, {
			contextAlbumId,
			contextPlaylistId,
			clientPlayId,
			playedAt,
		});
	}

	#setWaiting(waiting: boolean): void {
		this.#waiting = waiting;
		this.#syncTimer();
	}

	#syncTimer(): void {
		const wanted = this.#started && this.#visible && this.#waiting;
		if (wanted && !this.#stopTimer) {
			this.#stopTimer = this.#options.timer(() => this.#trigger(), REPLAY_INTERVAL_MS);
		} else if (!wanted && this.#stopTimer) {
			this.#stopTimer();
			this.#stopTimer = null;
		}
	}
}

/**
 * What a replay does with an entry, given the answer to it. A 401 is kept for
 * the account to sign in again, and a 5xx or no answer for a server that is not
 * back yet; either way the entries behind it would get the same answer, so the
 * replay stops. Any other 4xx can never succeed, so it is dropped rather than
 * block the rest.
 *
 * The spec leaves a 1xx or 3xx unspecified. Neither reaches here in practice
 * (fetch follows redirects and hides 1xx), so they are kept, which is the safe
 * choice: an entry is never lost to an answer nobody planned for.
 */
function replayOutcome(status: number | null): 'sent' | 'drop' | 'keep' {
	if (status === null || status === 401) return 'keep';
	if (status >= 200 && status < 300) return 'sent';
	if (status >= 400 && status < 500) return 'drop';
	// 1xx, 3xx and 5xx.
	return 'keep';
}

const KEY = Symbol('outbox');

export function setOutbox(outbox: Outbox): void {
	setContext(KEY, outbox);
}

/** Undefined outside the protected shell, such as under the root error boundary. */
export function getOutbox(): Outbox | undefined {
	return getContext<Outbox | undefined>(KEY);
}
