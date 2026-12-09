import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubLocalStorage } from './auth-test-support';
import {
	forgetSessionCredential,
	heldSessionCredential,
	keepSessionCredential,
	localStorageCredentialStore,
	resetSessionCredentialForTests,
	setCredentialStore,
} from './session-credential';

beforeEach(() => {
	stubLocalStorage();
	setCredentialStore(localStorageCredentialStore);
	resetSessionCredentialForTests();
});
afterEach(() => {
	vi.unstubAllGlobals();
});

describe('session credential', () => {
	it('holds nothing before a sign-in', async () => {
		expect(await heldSessionCredential()).toBeNull();
	});

	it('holds what was kept', async () => {
		await keepSessionCredential('s3ss10n');
		expect(await heldSessionCredential()).toBe('s3ss10n');
	});

	it('survives a reload: a fresh start reads it back from the store', async () => {
		await keepSessionCredential('s3ss10n');
		resetSessionCredentialForTests();
		expect(await heldSessionCredential()).toBe('s3ss10n');
	});

	it('is gone after it is forgotten, across a reload too', async () => {
		await keepSessionCredential('s3ss10n');
		await forgetSessionCredential();
		expect(await heldSessionCredential()).toBeNull();
		resetSessionCredentialForTests();
		expect(await heldSessionCredential()).toBeNull();
	});

	it('holds nothing when storage throws', async () => {
		vi.stubGlobal('localStorage', {
			getItem: () => {
				throw new Error('blocked');
			},
			setItem: () => {
				throw new Error('blocked');
			},
			removeItem: () => {
				throw new Error('blocked');
			},
		});
		resetSessionCredentialForTests();
		expect(await heldSessionCredential()).toBeNull();
		await expect(keepSessionCredential('s3ss10n')).resolves.toBeUndefined();
	});
});
