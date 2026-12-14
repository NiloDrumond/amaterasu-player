/**
 * The app's stores, backed by `@capacitor/preferences` (Android
 * SharedPreferences), so the Server address, device settings and session
 * survive restarts and Android killing the app. Selected at startup in the app
 * only (`hooks.client.ts`); the browser keeps local storage.
 *
 * No unit tests, like the other native-backed stores: checked on a phone.
 */
import { capacitorPlugin } from '$lib/platform';
import type { DeviceSettingsStore } from '$lib/services/device-settings';
import type { CredentialStore } from '$lib/services/session-credential';

/** The subset of `@capacitor/preferences` used here, read off the injected global. */
interface PreferencesPlugin {
	get(options: { key: string }): Promise<{ value: string | null }>;
	set(options: { key: string; value: string }): Promise<void>;
	remove(options: { key: string }): Promise<void>;
}

function preferences(): PreferencesPlugin {
	const plugin = capacitorPlugin<PreferencesPlugin>('Preferences');
	if (!plugin) throw new Error('The Preferences plugin is not in this build');
	return plugin;
}

// The same keys as the local storage stores, for one vocabulary across both.
const DEVICE_SETTINGS_PREFIX = 'amaterasu.device-settings.';
const CREDENTIAL_KEY = 'amaterasu.session-credential';

/**
 * A read that fails is answered as "nothing stored", as a fresh install would
 * be, so a broken read cannot stop the app from starting. Writes reject, so
 * their callers see the failure.
 */
async function read(plugin: PreferencesPlugin, key: string): Promise<string | null> {
	try {
		return (await plugin.get({ key })).value;
	} catch {
		return null;
	}
}

export function preferencesDeviceSettingsStore(): DeviceSettingsStore {
	const plugin = preferences();
	return {
		get: (key) => read(plugin, DEVICE_SETTINGS_PREFIX + key),
		set: (key, value) => plugin.set({ key: DEVICE_SETTINGS_PREFIX + key, value }),
		remove: (key) => plugin.remove({ key: DEVICE_SETTINGS_PREFIX + key }),
	};
}

export function preferencesCredentialStore(): CredentialStore {
	const plugin = preferences();
	return {
		load: () => read(plugin, CREDENTIAL_KEY),
		save: (sessionId) => plugin.set({ key: CREDENTIAL_KEY, value: sessionId }),
		clear: () => plugin.remove({ key: CREDENTIAL_KEY }),
	};
}
