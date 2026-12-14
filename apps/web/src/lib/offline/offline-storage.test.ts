import { describe, expect, it } from 'vitest';
import { CapacitorBlobStore } from '$lib/native/capacitor-blob-store';
import { createOfflineStorage } from './offline-storage';
import { OpfsBlobStore } from './opfs-blob-store';

describe('createOfflineStorage', () => {
	it('keeps downloaded bytes on the device filesystem in the app', () => {
		expect(createOfflineStorage({ native: true }).blobs).toBeInstanceOf(CapacitorBlobStore);
	});

	it('keeps downloaded bytes in the OPFS in the browser', () => {
		expect(createOfflineStorage({ native: false }).blobs).toBeInstanceOf(OpfsBlobStore);
	});
});
