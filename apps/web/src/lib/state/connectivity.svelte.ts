import { capacitorPlugin } from '$lib/platform';

/** Where connectivity comes from: the browser, or the native shell's own view. */
export interface ConnectivitySource {
	isOnline(): boolean;
	subscribe(onChange: (online: boolean) => void): () => void;
}

/**
 * Whether the app currently has a network, as a reactive flag. The source is
 * injected so the same store works in a browser, inside the Capacitor shell,
 * and in tests with a fake.
 */
export class Connectivity {
	online = $state(true);

	#source: ConnectivitySource;

	constructor(source: ConnectivitySource) {
		this.#source = source;
		this.online = source.isOnline();
	}

	/** Start listening. Returns the teardown. */
	start(): () => void {
		return this.#source.subscribe((online) => (this.online = online));
	}
}

/**
 * The subset of the Capacitor Network plugin we use. Read off the injected
 * global rather than importing the package, so the web build carries no native
 * dependency and the browser path stays untouched.
 */
interface CapacitorNetworkPlugin {
	getStatus(): Promise<{ connected: boolean }>;
	addListener(
		event: 'networkStatusChange',
		handler: (status: { connected: boolean }) => void,
		// The shell's injected proxy returns the handle itself; the npm package
		// wraps it in a promise. Either is accepted.
	): ListenerHandle | Promise<ListenerHandle>;
}

interface ListenerHandle {
	remove(): Promise<void> | void;
}

function browserSource(): ConnectivitySource {
	return {
		// Without a window (tests, prerender) there is nothing to be offline from.
		isOnline: () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
		subscribe(onChange) {
			if (typeof window === 'undefined') return () => {};
			const goOnline = () => onChange(true);
			const goOffline = () => onChange(false);
			window.addEventListener('online', goOnline);
			window.addEventListener('offline', goOffline);
			return () => {
				window.removeEventListener('online', goOnline);
				window.removeEventListener('offline', goOffline);
			};
		},
	};
}

function capacitorSource(): ConnectivitySource | null {
	const plugin = capacitorPlugin<CapacitorNetworkPlugin>('Network');
	if (!plugin) return null;

	// getStatus() is a promise but the store's first read is synchronous, so
	// until it resolves we answer from the WebView's own flag.
	let known: boolean | null = null;
	// If it rejects we keep falling back: a plugin that cannot report status is
	// not evidence that we are offline. A change event that lands first wins,
	// since it is newer than the status request.
	const initial: Promise<boolean | null> = plugin
		.getStatus()
		.then((status) => (known ??= status.connected))
		.catch(() => null);

	return {
		isOnline: () => known ?? browserSource().isOnline(),
		subscribe(onChange) {
			let stopped = false;
			const handle = Promise.resolve(
				plugin.addListener('networkStatusChange', (status) => {
					known = status.connected;
					onChange(status.connected);
				}),
			);
			// The store has already read isOnline() by now, so a native status that
			// differs from the WebView's flag has to be pushed once it arrives.
			void initial.then((connected) => {
				if (!stopped && connected !== null) onChange(connected);
			});
			// The handle arrives asynchronously, so the teardown has to wait for it.
			// If registering or removing failed there is no listener left to undo.
			return () => {
				stopped = true;
				void handle.then((h) => h.remove()).catch(() => {});
			};
		},
	};
}

export function createConnectivitySource(): ConnectivitySource {
	return capacitorSource() ?? browserSource();
}

let instance: Connectivity | null = null;

export function getConnectivity(): Connectivity {
	if (!instance) {
		instance = new Connectivity(createConnectivitySource());
		instance.start();
	}
	return instance;
}
