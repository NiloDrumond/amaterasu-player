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

export class Outbox {
	#options: OutboxOptions;
	#account: string | null = null;

	constructor(options: OutboxOptions) {
		this.#options = options;
	}

	setAccount(account: string | null): void {
		this.#account = account;
	}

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
		await this.#options.store.addOutboxEntry({
			kind: 'scrobble',
			account,
			trackId,
			clientPlayId,
			playedAt,
			contextAlbumId,
			contextPlaylistId,
		});
	}

	async replay(): Promise<void> {
		const account = this.#account;
		if (account === null) return;
		const { store } = this.#options;
		for (const entry of await store.listOutbox(account)) {
			const { trackId, clientPlayId, playedAt, contextAlbumId, contextPlaylistId } = entry;
			const status = await this.#options.scrobble(trackId, {
				contextAlbumId,
				contextPlaylistId,
				clientPlayId,
				playedAt,
			});
			const answer = classify(status);
			if (answer === 'keep') return;
			if (answer === 'reject') {
				this.#options.log('Outbox entry rejected, dropped', { kind: entry.kind, trackId, status });
			}
			await store.deleteOutboxEntry(entry.id);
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
