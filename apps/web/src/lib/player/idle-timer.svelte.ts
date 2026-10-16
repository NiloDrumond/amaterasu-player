/**
 * A flag that turns itself on after a quiet period, used to fade the
 * full-screen player's controls out of the way.
 *
 * The `shouldIdle` predicate is checked on every poke rather than once up
 * front, because the pokes come from pointer handlers that fire whatever the
 * player is doing. Asking at arm time is what keeps a stray mouse movement
 * from starting a countdown that has no business running.
 */
export class IdleTimer {
	idle = $state(false);

	#delayMs: number;
	#shouldIdle: () => boolean;
	#timer: ReturnType<typeof setTimeout> | null = null;

	constructor(delayMs: number, shouldIdle: () => boolean) {
		this.#delayMs = delayMs;
		this.#shouldIdle = shouldIdle;
	}

	/** Wake up, and start counting down again if conditions still allow idling. */
	poke() {
		this.idle = false;
		this.#cancel();
		if (!this.#shouldIdle()) return;
		this.#timer = setTimeout(() => (this.idle = true), this.#delayMs);
	}

	/** Wake up and stay awake. */
	stop() {
		this.idle = false;
		this.#cancel();
	}

	#cancel() {
		if (this.#timer === null) return;
		clearTimeout(this.#timer);
		this.#timer = null;
	}
}
