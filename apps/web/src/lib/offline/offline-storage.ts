import { CapacitorBlobStore } from '$lib/native/capacitor-blob-store';
import { isNativeApp } from '$lib/platform';
import type { BlobStore } from './blob-store';
import { IdbOfflineStore } from './idb-offline-store';
import type { OfflineStore } from './offline-store';
import { OpfsBlobStore } from './opfs-blob-store';

export type OfflineStorage = { store: OfflineStore; blobs: BlobStore };

/**
 * The single place the offline store implementations are named; everything
 * else takes the interfaces. Metadata stays in IndexedDB everywhere; the bytes
 * go to the device filesystem in the app and to the OPFS in the browser.
 *
 * Constructing them touches no browser API or plugin, so calling this outside
 * a browser is safe; the first read or write is what needs them.
 */
export function createOfflineStorage({ native }: { native: boolean }): OfflineStorage {
	return {
		store: new IdbOfflineStore(),
		blobs: native ? new CapacitorBlobStore() : new OpfsBlobStore(),
	};
}

let instance: OfflineStorage | null = null;

/** The real offline stores, constructed once on first use. */
export function getOfflineStorage(): OfflineStorage {
	instance ??= createOfflineStorage({ native: isNativeApp() });
	return instance;
}
