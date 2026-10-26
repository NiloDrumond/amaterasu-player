/**
 * Asks the browser to make this origin's storage persistent, so it is not
 * evicted under disk pressure.
 *
 * Called by the download queue right before the first download's first byte,
 * never at boot: browsers grant persistence on engagement.
 */

/**
 * Resolves true when storage is persistent, whether it already was or was just
 * granted. Resolves false when the Storage API is missing (private browsing,
 * older WebViews) or the browser refuses. Never rejects.
 */
export async function requestPersistentStorage(
	storage: Pick<StorageManager, 'persist' | 'persisted'> | undefined = globalThis.navigator
		?.storage,
): Promise<boolean> {
	if (!storage) return false;
	try {
		if (await storage.persisted()) return true;
		return await storage.persist();
	} catch {
		return false;
	}
}
