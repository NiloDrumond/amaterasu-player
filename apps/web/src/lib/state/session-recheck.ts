import { getContext, setContext } from 'svelte';
import type { ConnectivitySource } from './connectivity.svelte';

const RECHECK_INTERVAL_MS = 30_000;
const KEY = Symbol('session-recheck');

/** The dependency the protected layout declares and a recheck reruns. */
export const SESSION_DEPENDENCY = 'app:session';

/** Whether the tab is showing. Shaped like `ConnectivitySource`. */
export interface VisibilitySource {
	isVisible(): boolean;
	subscribe(onChange: (visible: boolean) => void): () => void;
}

/** Calls `onTick` every `ms`. Returns the teardown. */
export type Timer = (onTick: () => void, ms: number) => () => void;

export interface SessionRecheckOptions {
	connectivity: ConnectivitySource;
	visibility: VisibilitySource;
	/** Asks the server for the session. Answers its status, null if it never answered. */
	probe: () => Promise<number | null>;
	/** Reruns the layout load, which turns the answer into a session or a login. */
	rerun: () => Promise<unknown> | void;
	timer: Timer;
}

/**
 * Notices that a stale session's server is back. The layout load is the one
 * that decides what happens next, but it cannot be the probe: a 5xx would throw
 * from the layout and unmount the shell and the player. So this asks first, and
 * reruns the load only once the server has given a definite answer.
 *
 * A trigger while a check runs is ignored, and the check covers the rerun too:
 * the session stays stale until the load finishes, so a tick in that window
 * would only rerun it again.
 *
 * Anything that wants to rerun the layout from the error panel comes through
 * here for the same reason, so a retry cannot cost the listener the shell.
 */
export class SessionRecheck {
	#options: SessionRecheckOptions;
	#stop: (() => void) | null = null;
	#checking = false;

	constructor(options: SessionRecheckOptions) {
		this.#options = options;
	}

	/** Rechecks while stale. Safe to call with the same value on every navigation. */
	setStale(stale: boolean): void {
		if (stale && !this.#stop) this.#stop = this.#start();
		if (!stale && this.#stop) {
			this.#stop();
			this.#stop = null;
		}
	}

	#start(): () => void {
		const { connectivity, visibility, timer } = this.#options;

		let stopTimer: (() => void) | null = null;
		const syncTimer = (visible: boolean) => {
			stopTimer?.();
			stopTimer = visible ? timer(() => void this.check(), RECHECK_INTERVAL_MS) : null;
		};
		syncTimer(visibility.isVisible());

		const stopVisibility = visibility.subscribe((visible) => {
			syncTimer(visible);
			if (visible) void this.check();
		});

		// Only a transition counts. The LAN case never reports one, which is what
		// the timer is for.
		let wasOnline = connectivity.isOnline();
		const stopConnectivity = connectivity.subscribe((online) => {
			if (online && !wasOnline) void this.check();
			wasOnline = online;
		});

		return () => {
			stopTimer?.();
			stopVisibility();
			stopConnectivity();
		};
	}

	/** Asks the server now. Does nothing unless stale, or while a check is running. */
	async check(): Promise<void> {
		if (!this.#stop) return;
		await this.#ask(() => this.#stop !== null);
	}

	/**
	 * Asks once, stale or not, and starts no rechecks. For a retry during a
	 * mid-session outage: the layout is just as exposed to a 5xx there, while a
	 * server is still starting up.
	 */
	async retry(): Promise<void> {
		await this.#ask(() => true);
	}

	async #ask(stillWanted: () => boolean): Promise<void> {
		if (this.#checking) return;
		this.#checking = true;
		try {
			const status = await this.#options.probe();
			const definite = status === 401 || (status !== null && status >= 200 && status < 300);
			if (definite && stillWanted()) await this.#options.rerun();
		} finally {
			this.#checking = false;
		}
	}
}

export function setSessionRecheck(recheck: SessionRecheck): void {
	setContext(KEY, recheck);
}

/** Undefined outside the protected shell, such as under the root error boundary. */
export function getSessionRecheck(): SessionRecheck | undefined {
	return getContext<SessionRecheck | undefined>(KEY);
}

export const intervalTimer: Timer = (onTick, ms) => {
	const id = setInterval(onTick, ms);
	return () => clearInterval(id);
};

export function createVisibilitySource(): VisibilitySource {
	const isVisible = () => document.visibilityState === 'visible';
	return {
		isVisible,
		subscribe(onChange) {
			const notify = () => onChange(isVisible());
			document.addEventListener('visibilitychange', notify);
			return () => document.removeEventListener('visibilitychange', notify);
		},
	};
}
