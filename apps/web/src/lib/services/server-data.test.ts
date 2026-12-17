import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubLocalStorage } from './auth-test-support';
import {
	localStorageDeviceSettingsStore,
	setDeviceSettingsStore,
	setServerAddress,
} from './device-settings';
import { needsOnboarding } from './server-data';

function inTheApp() {
	vi.stubGlobal('Capacitor', { isNativePlatform: () => true });
}

beforeEach(() => {
	stubLocalStorage();
	setDeviceSettingsStore(localStorageDeviceSettingsStore);
});
afterEach(() => {
	vi.unstubAllGlobals();
});

describe('needsOnboarding', () => {
	it('sends every route to onboarding in the app with no saved address', async () => {
		inTheApp();
		expect(await needsOnboarding()).toBe(true);
	});

	it('does not once an address is saved', async () => {
		inTheApp();
		await setServerAddress({ address: 'https://music.example.com', instanceId: 'abc' });
		expect(await needsOnboarding()).toBe(false);
	});

	it('never does in the browser', async () => {
		expect(await needsOnboarding()).toBe(false);
	});
});
