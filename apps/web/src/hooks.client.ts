import type { HandleClientError } from '@sveltejs/kit';
import { setApiBase } from '$lib/config';
import { initClientLogging, logger } from '$lib/services/logger';

// Dev-only: a non-production build can point at a Server on another origin,
// for the walkthrough that serves the bundle at `https://localhost` the way the
// app will. P6b's onboarding replaces this with the address the listener types.
// Set before any load function runs, so the first request already uses it.
if (import.meta.env.MODE !== 'production' && import.meta.env.VITE_DEV_API_BASE) {
	setApiBase(import.meta.env.VITE_DEV_API_BASE);
}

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
