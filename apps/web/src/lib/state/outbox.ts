import type { ScrobbleParams } from '$lib/bindings/request/track/scrobble-params';
import type { OfflineStore } from '$lib/offline/offline-store';
import type { ConnectivitySource } from './connectivity.svelte';
import type { Timer, VisibilitySource } from './session-recheck';

/** A play that crossed the scrobble threshold. */
export interface Play {
	trackId: string;
	contextAlbumId: string | null;
	contextPlaylistId: string | null;
}

export interface OutboxOptions {
	connectivity: ConnectivitySource;
	visibility: VisibilitySource;
	timer: Timer;
	store: Pick<OfflineStore, 'addOutboxEntry' | 'listOutbox' | 'deleteOutboxEntry'>;
	/** Sends a scrobble. Answers its status, null if it never answered. */
	scrobble: (trackId: string, params: ScrobbleParams) => Promise<number | null>;
	log: (message: string, context: Record<string, unknown>) => void;
	now: () => Date;
	/** A new UUID for a play. */
	newId: () => string;
}

const REPLAY_INTERVAL_MS = 30_000;

/**
 * Keeps the plays that got no response and sends them once the server can be
 * reached. Each entry belongs to the account that made it, and only that
 * account's session sends it.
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
	 * Sends the current account's entries, oldest first. Resolves when the
	 * replay is done; during one, resolves with that one instead of starting
	 * another.
	 */
	replay(): Promise<void> {
		if (this.#running) return this.#running;
		const account = this.#account;
		this.#running = this.#replay(account).finally(() => {
			this.#running = null;
			// The account changed during this replay, and its launch was ignored.
			if (this.#account !== account) void this.replay();
		});
		return this.#running;
	}

	#trigger(): void {
		if (this.#waiting) void this.replay();
	}

	async #replay(account: string | null): Promise<void> {
		if (account === null) return;
		const { store } = this.#options;
		try {
			for (const entry of await store.listOutbox(account)) {
				// An entry is sent only by its own account's session.
				if (this.#account !== account) break;
				const { trackId, clientPlayId, playedAt, contextAlbumId, contextPlaylistId } = entry;
				const status = await this.#options.scrobble(trackId, {
					contextAlbumId,
					contextPlaylistId,
					clientPlayId,
					playedAt,
				});
				const answer = classify(status);
				if (answer === 'keep') break;
				if (answer === 'reject') {
					this.#options.log('Outbox entry rejected, dropped', {
						kind: entry.kind,
						trackId,
						status,
					});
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
 * What a replay does with an answer. A 401 is kept for the account to sign in
 * again, and a 5xx or no answer for a server that is not back yet; either way
 * the entries behind it would get the same answer, so the replay stops. Any
 * other 4xx can never succeed, so it is dropped rather than block the rest.
 */
function classify(status: number | null): 'sent' | 'reject' | 'keep' {
	if (status === null || status === 401) return 'keep';
	if (status >= 200 && status < 300) return 'sent';
	if (status >= 400 && status < 500) return 'reject';
	return 'keep';
}
