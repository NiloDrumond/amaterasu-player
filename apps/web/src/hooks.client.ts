import type { ClientInit, HandleClientError } from '@sveltejs/kit';
import { dev } from '$app/environment';
import { installBackButton } from '$lib/native/back-button';
import {
	preferencesCredentialStore,
	preferencesDeviceSettingsStore,
} from '$lib/native/preferences';
import { isNativeApp } from '$lib/platform';
import { registerServiceWorker } from '$lib/service-worker/register';
import { setDeviceSettingsStore } from '$lib/services/device-settings';
import { initClientLogging, logger } from '$lib/services/logger';
import { bootServerAddress } from '$lib/services/server-address';
import { setCredentialStore } from '$lib/services/session-credential';

/**
 * Runs once, before the first load function. Reading the saved Server address
 * is asynchronous (preferences in the app), so it happens here rather than at
 * module scope, after the app's preferences-backed stores are selected.
 */
export const init: ClientInit = async () => {
	const native = isNativeApp();
	if (native) {
		setDeviceSettingsStore(preferencesDeviceSettingsStore());
		setCredentialStore(preferencesCredentialStore());
		installBackButton();
	}
	// Registered by hand (`serviceWorker.register: false` in svelte.config.js)
	// so the app can skip it. After `load`, as SvelteKit's own registration did,
	// so it does not compete with the first page for the network.
	const register = () => registerServiceWorker({ native, container: navigator.serviceWorker, dev });
	if (document.readyState === 'complete') register();
	else addEventListener('load', register, { once: true });

	await bootServerAddress();
};

// Register global window error / unhandledrejection listeners and the
// flush-on-unload handlers. Runs once when the client bundle loads.
initClientLogging();

export const handleError: HandleClientError = ({ error, event, status, message }) => {
	// 404s are routine navigation noise, not actionable errors.
	if (status !== 404) {
		logger.captureError(error, {
			source: 'sveltekit-client',
			status,
			route: event.route?.id ?? undefined,
		});
	}
	return { message };
};
