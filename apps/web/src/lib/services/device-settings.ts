import type { TranscodeProfile } from '$lib/bindings/response/transcode/transcode-profile';

/**
 * **Device settings**: chosen once per device, not per Account, and kept
 * across restarts and sign-outs. Signing out never touches this store.
 *
 * The store holds strings by key, so each setting picks its own key and
 * encoding; the Server address and Wi-Fi only join the download profile here.
 */
export interface DeviceSettingsStore {
	get(key: string): Promise<string | null>;
	set(key: string, value: string): Promise<void>;
	remove(key: string): Promise<void>;
}

const KEY_PREFIX = 'amaterasu.device-settings.';

/**
 * Backed by `localStorage`, for the browser. Every access is guarded because
 * `localStorage` can throw (private mode, blocked site data); a failed write
 * costs only remembering the setting on reload.
 */
export const localStorageDeviceSettingsStore: DeviceSettingsStore = {
	async get(key) {
		try {
			return localStorage.getItem(KEY_PREFIX + key);
		} catch {
			return null;
		}
	},
	async set(key, value) {
		try {
			localStorage.setItem(KEY_PREFIX + key, value);
		} catch {
			// Best effort, see above.
		}
	},
	async remove(key) {
		try {
			localStorage.removeItem(KEY_PREFIX + key);
		} catch {
			// Best effort, see above.
		}
	},
};

let store: DeviceSettingsStore = localStorageDeviceSettingsStore;
/** Each key read from the store once, on first use, then kept in memory. */
let held = new Map<string, Promise<string | null>>();

/** Swaps the store; the next read of each key loads from it, as a fresh start does. */
export function setDeviceSettingsStore(next: DeviceSettingsStore): void {
	store = next;
	held = new Map();
}

function read(key: string): Promise<string | null> {
	let value = held.get(key);
	if (!value) {
		value = store.get(key);
		held.set(key, value);
	}
	return value;
}

async function write(key: string, value: string): Promise<void> {
	held.set(key, Promise.resolve(value));
	await store.set(key, value);
}

const DOWNLOAD_PROFILE = 'download-profile';
export const DEFAULT_DOWNLOAD_PROFILE: TranscodeProfile = 'mp3-320';
/** The profiles a listener can pick for downloads, in the order they are offered. */
export const DOWNLOAD_PROFILES: readonly { value: TranscodeProfile; label: string }[] = [
	{ value: 'mp3-320', label: 'MP3 320' },
	{ value: 'opus-128', label: 'Opus 128' },
	{ value: 'original', label: 'Original' },
];

function isDownloadProfile(value: string | null): value is TranscodeProfile {
	return DOWNLOAD_PROFILES.some((profile) => profile.value === value);
}

/** The profile new downloads are fetched with: the one chosen, or `mp3-320`. */
export async function downloadProfile(): Promise<TranscodeProfile> {
	const stored = await read(DOWNLOAD_PROFILE);
	return isDownloadProfile(stored) ? stored : DEFAULT_DOWNLOAD_PROFILE;
}

export async function setDownloadProfile(profile: TranscodeProfile): Promise<void> {
	await write(DOWNLOAD_PROFILE, profile);
}
