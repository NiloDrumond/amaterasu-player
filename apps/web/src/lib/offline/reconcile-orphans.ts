import type { BlobStore } from './blob-store';
import type { OfflineStore } from './offline-store';

/**
 * Deletes every blob whose key no `done` download record names: bytes whose
 * record was lost (IndexedDB cleared, a removal that failed half-way) and the
 * leftovers of a download killed with its tab or app.
 *
 * Run at launch, before the download queue starts: a store may list in-flight
 * downloads among its keys, and those must not be taken for orphans. Records
 * whose bytes are missing are left to the existing check, which treats such a
 * track as not downloaded.
 */
export async function reconcileOrphans(store: OfflineStore, blobs: BlobStore): Promise<void> {
	const named = new Set(
		(await store.listDownloads())
			.filter((record) => record.status === 'done' && record.blobKey !== null)
			.map((record) => record.blobKey),
	);
	for (const key of await blobs.keys()) {
		if (!named.has(key)) await blobs.delete(key);
	}
}
