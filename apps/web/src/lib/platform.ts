interface CapacitorGlobal {
	isNativePlatform?: () => boolean;
	Plugins?: Record<string, unknown>;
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
