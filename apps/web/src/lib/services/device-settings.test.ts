import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubLocalStorage } from './auth-test-support';
import { signOut } from './auth-service';
import {
	downloadProfile,
	localStorageDeviceSettingsStore,
	serverAddress,
	setDeviceSettingsStore,
	setDownloadProfile,
	setServerAddress,
	setWifiOnly,
	wifiOnly,
} from './device-settings';

beforeEach(() => {
	stubLocalStorage();
	setDeviceSettingsStore(localStorageDeviceSettingsStore);
});
afterEach(() => {
	vi.unstubAllGlobals();
});

describe('download profile', () => {
	it('is mp3-320 until one is chosen', async () => {
		expect(await downloadProfile()).toBe('mp3-320');
	});

	it('is the one chosen', async () => {
		await setDownloadProfile('opus-128');
		expect(await downloadProfile()).toBe('opus-128');
	});

	it('survives a reload: a fresh start reads it back from the store', async () => {
		await setDownloadProfile('original');
		setDeviceSettingsStore(localStorageDeviceSettingsStore);
		expect(await downloadProfile()).toBe('original');
	});

	it('survives signing out', async () => {
		await setDownloadProfile('opus-128');
		await signOut(async () => new Response(null, { status: 204 }));
		setDeviceSettingsStore(localStorageDeviceSettingsStore);
		expect(await downloadProfile()).toBe('opus-128');
	});

	it('is mp3-320 when the stored value is not a profile', async () => {
		localStorage.setItem('amaterasu.device-settings.download-profile', 'flac-9000');
		setDeviceSettingsStore(localStorageDeviceSettingsStore);
		expect(await downloadProfile()).toBe('mp3-320');
	});

	it('is mp3-320 when storage throws, and a choice still holds for the session', async () => {
		const blocked = () => {
			throw new Error('blocked');
		};
		vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
		setDeviceSettingsStore(localStorageDeviceSettingsStore);
		expect(await downloadProfile()).toBe('mp3-320');
		await expect(setDownloadProfile('original')).resolves.toBeUndefined();
		expect(await downloadProfile()).toBe('original');
	});
});

describe('Wi-Fi only', () => {
	it('is on until turned off', async () => {
		expect(await wifiOnly()).toBe(true);
	});

	it('stays off across a reload once turned off, and on once turned back on', async () => {
		await setWifiOnly(false);
		setDeviceSettingsStore(localStorageDeviceSettingsStore);
		expect(await wifiOnly()).toBe(false);

		await setWifiOnly(true);
		setDeviceSettingsStore(localStorageDeviceSettingsStore);
		expect(await wifiOnly()).toBe(true);
	});

	it('survives signing out', async () => {
		await setWifiOnly(false);
		await signOut(async () => new Response(null, { status: 204 }));
		setDeviceSettingsStore(localStorageDeviceSettingsStore);
		expect(await wifiOnly()).toBe(false);
	});
});

describe('a write the store rejects', () => {
	it('rejects, and leaves the setting as the store still holds it', async () => {
		const held = new Map<string, string>();
		let failing = false;
		setDeviceSettingsStore({
			get: async (key) => held.get(key) ?? null,
			set: async (key, value) => {
				if (failing) throw new Error('disk full');
				held.set(key, value);
			},
			remove: async (key) => void held.delete(key),
		});
		const before = { address: 'https://home.example', instanceId: 'one' };
		await setServerAddress(before);

		failing = true;
		await expect(
			setServerAddress({ address: 'https://other.example', instanceId: 'two' }),
		).rejects.toThrow('disk full');

		expect(await serverAddress()).toEqual(before);
	});
});
