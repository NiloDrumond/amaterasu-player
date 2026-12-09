import type { MediaTokenResponse } from '$lib/bindings/response/auth/media-token-response';
import { isCrossOriginMode, setMediaTokenSource } from '$lib/config';
import { api, type Result } from './api';

/** How long after a failed mint the holder asks again. */
const RETRY_MS = 60_000;

type Schedule = (run: () => void, ms: number) => () => void;

const timeout: Schedule = (run, ms) => {
	const id = setTimeout(run, ms);
	return () => clearTimeout(id);
};

export interface MediaTokenHolderOptions {
	/** Asks the Server for a media token for the current session. */
	mint: () => Promise<Result<MediaTokenResponse>>;
	schedule?: Schedule;
}

interface Held {
	token: string;
	expiresAt: number;
}

/**
 * Keeps the **media token** that `mediaUrl()` appends to stream, download and
 * cover URLs in cross-origin mode. It lives in memory only.
 *
 * It mints when started, refreshes at half-life, and mints on demand when a
 * reader finds none or finds it expired (a device asleep through the refresh).
 * A Server that cannot be reached is not an error: offline, media plays from
 * Downloads, so the holder just stays empty and tries again later.
 */
export class MediaTokenHolder {
	#mint: () => Promise<Result<MediaTokenResponse>>;
	#schedule: Schedule;
	#held: Held | null = null;
	#active = false;
	#inFlight: Promise<boolean> | null = null;
	#cancelTimer: (() => void) | null = null;
	/** A failed mint holds back on-demand reads until the retry. */
	#coolingDown = false;

	constructor(options: MediaTokenHolderOptions) {
		this.#mint = options.mint;
		this.#schedule = options.schedule ?? timeout;
	}

	/** Mints unless a fresh token is already held. Never throws. */
	async start(): Promise<void> {
		this.#active = true;
		if (this.#fresh()) return;
		await this.#refresh();
	}

	/** The token to use right now, or null. Mints in the background when it has none. */
	current(): string | null {
		const fresh = this.#fresh();
		if (fresh) return fresh.token;
		if (this.#active && !this.#coolingDown) void this.#refresh();
		return null;
	}

	/** A fresh token, minting first if none is held. Null when it cannot be had. */
	async ensure(): Promise<string | null> {
		if (!this.#fresh()) {
			this.#active = true;
			await this.#refresh();
		}
		return this.#fresh()?.token ?? null;
	}

	/**
	 * A newly minted token, even if the one held still looks fresh: the
	 * Server's clock decides expiry, not this device's. Null when no new token
	 * can be had, as with the Server unreachable.
	 */
	async renew(): Promise<string | null> {
		this.#active = true;
		const minted = await this.#refresh();
		return minted ? (this.#fresh()?.token ?? null) : null;
	}

	/** Drops the token and stops refreshing, as signing out does. */
	clear(): void {
		this.#active = false;
		this.#held = null;
		this.#coolingDown = false;
		this.#cancelTimer?.();
		this.#cancelTimer = null;
	}

	#fresh(): Held | null {
		return this.#held && this.#held.expiresAt > Date.now() ? this.#held : null;
	}

	/** Mints, joining a mint already in flight. Answers whether a token was minted. */
	#refresh(): Promise<boolean> {
		this.#inFlight ??= this.#mintOnce().finally(() => {
			this.#inFlight = null;
		});
		return this.#inFlight;
	}

	async #mintOnce(): Promise<boolean> {
		this.#cancelTimer?.();
		this.#cancelTimer = null;
		let result: Result<MediaTokenResponse>;
		try {
			result = await this.#mint();
		} catch {
			result = { data: null, error: 'Failed to mint a media token', status: null };
		}
		if (!this.#active) return false;

		if (result.data) {
			const expiresAt = Date.parse(result.data.expiresAt);
			this.#held = { token: result.data.token, expiresAt };
			this.#coolingDown = false;
			const halfLife = Math.max((expiresAt - Date.now()) / 2, RETRY_MS);
			this.#cancelTimer = this.#schedule(() => void this.#refresh(), halfLife);
			return true;
		}
		if (result.status === 401) {
			// The session is gone: there is nothing to mint for until a sign-in.
			this.clear();
			return false;
		}
		// Unreachable or failing: keep a token still in date, and try again.
		this.#coolingDown = true;
		this.#cancelTimer = this.#schedule(() => void this.#refresh(), RETRY_MS);
		return false;
	}
}

/** The app's one holder, which `mediaUrl()` reads in cross-origin mode. */
export const mediaTokens = new MediaTokenHolder({
	mint: () => api<MediaTokenResponse>(fetch, '/api/auth/media-token', { method: 'POST' }),
});
setMediaTokenSource(() => mediaTokens.current());

/**
 * Starts the holder in cross-origin mode, after sign-in and when the protected
 * layout loads with a session. The web deployment mints nothing.
 */
export async function startMediaTokens(): Promise<void> {
	if (isCrossOriginMode()) await mediaTokens.start();
}

export function stopMediaTokens(): void {
	mediaTokens.clear();
}
