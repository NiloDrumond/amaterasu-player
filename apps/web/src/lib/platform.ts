interface CapacitorGlobal {
	isNativePlatform?: () => boolean;
	Plugins?: Record<string, unknown>;
	convertFileSrc?: (filePath: string) => string;
}

function capacitor(): CapacitorGlobal | undefined {
	return (globalThis as { Capacitor?: CapacitorGlobal }).Capacitor;
}

/**
 * **In the app**: the bundle runs inside the Capacitor shell on a native
 * platform. Every app-only behaviour is gated on this, never on cross-origin
 * mode, so a browser at `https://localhost` against another origin behaves as
 * the browser does.
 *
 * Feature-detected from the global the native shell injects, so the browser
 * bundle imports nothing from Capacitor.
 */
export function isNativeApp(): boolean {
	return capacitor()?.isNativePlatform?.() === true;
}

/**
 * A native plugin, by its Capacitor name (`Preferences`, `Network`, `App`…),
 * or null outside the app.
 *
 * The Android shell injects a proxy for every plugin it was built with into
 * `window.Capacitor.Plugins`, so the web bundle reaches plugins through this
 * global and never imports a plugin package: the browser bundle carries no
 * native code. Each caller declares the subset of the plugin's API it uses.
 */
export function capacitorPlugin<T>(name: string): T | null {
	return (capacitor()?.Plugins?.[name] as T | undefined) ?? null;
}

/**
 * A URL the WebView can load for a file on the device (`file://` or an
 * absolute path), served by the shell's local server with Range support, so
 * `<audio>` can seek in it. Only meaningful in the app; outside it the path is
 * returned unchanged.
 */
export function convertFileSrc(filePath: string): string {
	return capacitor()?.convertFileSrc?.(filePath) ?? filePath;
}

/** What a native plugin's `addListener` gives back, to stop listening with. */
export interface PluginListenerHandle {
	remove(): Promise<void> | void;
}

/**
 * Listens to a native plugin's event, and returns the teardown. The shell's
 * injected proxy returns the handle itself, the npm packages a promise of it;
 * either is accepted. A listener that failed to register, or to be removed,
 * leaves nothing to undo, so neither failure surfaces.
 */
export function addPluginListener<E extends string, T>(
	plugin: {
		addListener(
			event: E,
			listener: (data: T) => void,
		): PluginListenerHandle | Promise<PluginListenerHandle>;
	},
	event: E,
	listener: (data: T) => void,
): () => void {
	let handle: Promise<PluginListenerHandle>;
	try {
		handle = Promise.resolve(plugin.addListener(event, listener));
	} catch (error) {
		handle = Promise.reject(error);
	}
	handle.catch(() => {});
	return () => void handle.then((h) => h.remove()).catch(() => {});
}
