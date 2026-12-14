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
	const capacitor = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
	return capacitor?.isNativePlatform?.() === true;
}
