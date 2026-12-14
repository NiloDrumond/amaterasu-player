import { addPluginListener, capacitorPlugin, type PluginListenerHandle } from '$lib/platform';

/**
 * What kind of network the device is on, as `@capacitor/network` names it.
 * Only `cellular` holds downloads back under Wi-Fi only; `none` is offline,
 * which the queue does not need to know about.
 */
export type NetworkKind = 'wifi' | 'cellular' | 'unknown' | 'none';

/**
 * Where the network kind comes from: the native shell, or nothing in the
 * browser. `current()` is null until the source knows, which in the app is
 * until the plugin first answers; the queue holds Wi-Fi only downloads until then.
 */
export interface NetworkKindSource {
	current(): NetworkKind | null;
	subscribe(onChange: (kind: NetworkKind) => void): () => void;
}

/** The status `@capacitor/network` reports, in the fields this app reads. */
export interface NetworkStatus {
	connected: boolean;
	connectionType: NetworkKind;
}

/**
 * The subset of the Capacitor Network plugin used for connectivity and the
 * network kind, read off the injected global.
 */
export interface CapacitorNetworkPlugin {
	getStatus(): Promise<NetworkStatus>;
	addListener(
		event: 'networkStatusChange',
		listener: (status: NetworkStatus) => void,
	): PluginListenerHandle | Promise<PluginListenerHandle>;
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
	// the kind is not known. A plugin that cannot answer counts as `unknown`,
	// which allows. A change event that lands first wins.
	let known: NetworkKind | null = null;
	const initial: Promise<NetworkKind> = plugin
		.getStatus()
		.then((status) => status.connectionType)
		.catch((): NetworkKind => 'unknown')
		.then((kind) => (known ??= kind));

	return {
		current: () => known,
		subscribe(onChange) {
			let stopped = false;
			const stopListening = addPluginListener(plugin, 'networkStatusChange', (status) => {
				known = status.connectionType;
				onChange(status.connectionType);
			});
			void initial.then((kind) => {
				if (!stopped) onChange(kind);
			});
			return () => {
				stopped = true;
				stopListening();
			};
		},
	};
}

export function createNetworkKindSource(): NetworkKindSource {
	return capacitorSource() ?? browserSource;
}
