import type { ClientInit, HandleClientError } from '@sveltejs/kit';
import { initClientLogging, logger } from '$lib/services/logger';
import { bootServerAddress } from '$lib/services/server-address';

/**
 * Runs once, before the first load function. Reading the saved Server address
 * is asynchronous (preferences in the app), so it happens here rather than at
 * module scope. The app's preferences-backed stores must be selected above this
 * read, with `setDeviceSettingsStore` and `setCredentialStore`.
 */
export const init: ClientInit = async () => {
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
