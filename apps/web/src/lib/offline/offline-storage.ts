import type { BlobStore } from './blob-store';
import { IdbOfflineStore } from './idb-offline-store';
import type { OfflineStore } from './offline-store';
import { OpfsBlobStore } from './opfs-blob-store';

export type OfflineStorage = { store: OfflineStore; blobs: BlobStore };

let instance: OfflineStorage | null = null;

/**
 * The real offline stores, constructed once on first use. The single place the
 * browser implementations are named; everything else takes the interfaces.
 *
 * Constructing them touches no browser API, so calling this outside a browser
 * is safe; the first read or write is what needs IndexedDB and the OPFS.
 */
export function getOfflineStorage(): OfflineStorage {
	instance ??= { store: new IdbOfflineStore(), blobs: new OpfsBlobStore() };
	return instance;
}
