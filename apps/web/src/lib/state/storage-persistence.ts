/**
 * Asks the browser to make this origin's storage persistent, so it is not
 * evicted under disk pressure.
 *
 * No call site yet, on purpose: persistence is requested on the first download,
 * and downloads arrive with P5. P4 ships this helper uncalled so P5 can use it
 * without designing the storage side again.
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
