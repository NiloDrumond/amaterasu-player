/** The part of `navigator.serviceWorker` registration needs. */
export interface ServiceWorkerRegistrar {
	register(url: string, options: RegistrationOptions): Promise<unknown>;
}

export interface RegisterOptions {
	/** In the app: the bundle ships inside the APK, so the service worker is never registered. */
	native: boolean;
	/** Absent when the browser has no service workers. */
	container: ServiceWorkerRegistrar | undefined;
	/** SvelteKit serves the dev service worker as an ES module. */
	dev: boolean;
}

/**
 * Registers the service worker in the browser, as SvelteKit's automatic
 * registration did, and never in the app: there it adds nothing offline, and
 * its cached shell could serve an old bundle after an app update.
 */
export function registerServiceWorker({ native, container, dev }: RegisterOptions): void {
	if (native) return;
	void container?.register('/service-worker.js', { type: dev ? 'module' : 'classic' });
}
