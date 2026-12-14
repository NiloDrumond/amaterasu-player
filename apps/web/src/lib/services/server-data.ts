import { isNativeApp } from '$lib/platform';
import { clearPersistedPlayer } from '$lib/player/player-persistence.svelte';
import { getOfflineStorage } from '$lib/offline/offline-storage';
import { getDownloads } from '$lib/state/downloads.svelte';
import { stopMediaTokens } from './media-token';
import { serverAddress } from './device-settings';
import { clearCachedUser } from './offline-identity';
import type { BuildRules, ServerData } from './server-address';
import { forgetSessionCredential } from './session-credential';

/**
 * The build's rules for a Server address. A production build, as the release
 * app and the web deployment are, refuses `http://`. A dev build
 * (`--mode development`) accepts it, for a Server on the LAN or on loopback.
 */
export const buildRules: BuildRules = { allowHttp: import.meta.env.MODE !== 'production' };

/** What belongs to the current Server on this device, for "Change server" to count and clear. */
export function serverDataOnThisDevice(): ServerData {
	const { store } = getOfflineStorage();
	return {
		countDownloads: async () => (await store.listDownloads()).length,
		countOutbox: () => store.countOutbox(),
		// The existing clear-all, so the queue stops before the bytes go.
		clearDownloads: () => getDownloads().clearAll(),
		clearOutbox: () => store.clearOutbox(),
		forgetSessionCredential: async () => {
			stopMediaTokens();
			await forgetSessionCredential();
		},
		forgetCachedAccount: clearCachedUser,
		forgetPlayerQueue: clearPersistedPlayer,
	};
}

/**
 * Whether this route must give way to onboarding: in the app with no saved
 * address, nothing has a Server to ask. The browser never needs it: its empty
 * API base means the Server that served the page.
 */
export async function needsOnboarding(): Promise<boolean> {
	return isNativeApp() && (await serverAddress()) === null;
}
