import { capacitorPlugin } from '$lib/platform';

/** What the back button can do: go back a page, or leave the app. */
export interface BackButtonDevice {
	back(): void;
	exitApp(): Promise<void>;
}

/** Goes back a page, and leaves the app from the first page, as a native app does. */
export function handleBackButton(event: { canGoBack: boolean }, device: BackButtonDevice): void {
	if (event.canGoBack) device.back();
	else void device.exitApp();
}

/** The subset of `@capacitor/app` used here, read off the injected global. */
interface CapacitorAppPlugin {
	addListener(event: 'backButton', handler: (event: { canGoBack: boolean }) => void): unknown;
	exitApp(): Promise<void>;
}

/**
 * Takes over the Android back button in the app. Without a listener the App
 * plugin goes back in WebView history but does nothing on the first page, so
 * the app could never be left with it.
 */
export function installBackButton(): void {
	const app = capacitorPlugin<CapacitorAppPlugin>('App');
	if (!app) return;
	const device: BackButtonDevice = { back: () => history.back(), exitApp: () => app.exitApp() };
	// The handle is never needed: the listener lives as long as the app. The
	// shell's proxy returns it directly, the npm package as a promise.
	void Promise.resolve(
		app.addListener('backButton', (event) => handleBackButton(event, device)),
	).catch(() => {});
}
