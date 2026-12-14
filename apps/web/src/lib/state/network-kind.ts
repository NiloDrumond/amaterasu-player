import { capacitorPlugin } from '$lib/platform';

/**
 * What kind of network the device is on, as `@capacitor/network` names it.
 * Only `cellular` holds downloads back under Wi-Fi only; `none` is offline,
 * which the queue does not need to know about.
 */
export type NetworkKind = 'wifi' | 'cellular' | 'unknown' | 'none';

/** Where the network kind comes from: the native shell, or nothing in the browser. */
export interface NetworkKindSource {
	current(): NetworkKind;
	subscribe(onChange: (kind: NetworkKind) => void): () => void;
}

/** The subset of the Capacitor Network plugin this uses, read off the injected global. */
interface CapacitorNetworkPlugin {
	getStatus(): Promise<{ connectionType: NetworkKind }>;
	addListener(
		event: 'networkStatusChange',
		handler: (status: { connectionType: NetworkKind }) => void,
		// The shell's injected proxy returns the handle itself; the npm package
		// wraps it in a promise. Either is accepted.
	): ListenerHandle | Promise<ListenerHandle>;
}

interface ListenerHandle {
	remove(): Promise<void> | void;
}

/** The browser cannot tell, so it always allows: Wi-Fi only is app-only. */
const browserSource: NetworkKindSource = {
	current: () => 'unknown',
	subscribe: () => () => {},
};

function capacitorSource(): NetworkKindSource | null {
	const plugin = capacitorPlugin<CapacitorNetworkPlugin>('Network');
	if (!plugin) return null;

	// The first read is synchronous and getStatus() is not, so until it answers
	// the kind is `unknown`, which allows. A change event that lands first wins.
	let known: NetworkKind | null = null;
	const initial: Promise<NetworkKind | null> = plugin
		.getStatus()
		.then((status) => (known ??= status.connectionType))
		.catch(() => null);

	return {
		current: () => known ?? 'unknown',
		subscribe(onChange) {
			let stopped = false;
			const handle = Promise.resolve(
				plugin.addListener('networkStatusChange', (status) => {
					known = status.connectionType;
					onChange(status.connectionType);
				}),
			);
			void initial.then((kind) => {
				if (!stopped && kind !== null) onChange(kind);
			});
			return () => {
				stopped = true;
				void handle.then((h) => h.remove()).catch(() => {});
			};
		},
	};
}

export function createNetworkKindSource(): NetworkKindSource {
	return capacitorSource() ?? browserSource;
}
