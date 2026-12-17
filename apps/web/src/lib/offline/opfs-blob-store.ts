import { FetchIntoError, streamFetch, type BlobStore } from './blob-store';

const DIRECTORY = 'downloads';

/**
 * `BlobStore` over the Origin Private File System: one file per key, fetched
 * and written as a stream so a whole album never sits in memory.
 *
 * Browser-only and without a unit test, like `IdbOfflineStore`; the offline
 * checklist covers it.
 */
export class OpfsBlobStore implements BlobStore {
	#dir: Promise<FileSystemDirectoryHandle> | null = null;

	#directory(): Promise<FileSystemDirectoryHandle> {
		this.#dir ??= navigator.storage
			.getDirectory()
			.then((root) => root.getDirectoryHandle(DIRECTORY, { create: true }))
			.catch((error) => {
				this.#dir = null;
				throw error;
			});
		return this.#dir;
	}

	async fetchInto(
		key: string,
		url: string,
		signal: AbortSignal,
		onProgress: (bytes: number, total: number | null) => void,
	): Promise<number> {
		const name = fileName(key);
		let dir: FileSystemDirectoryHandle;
		let writable: FileSystemWritableFileStream;
		try {
			dir = await this.#directory();
			const handle = await dir.getFileHandle(name, { create: true });
			writable = await handle.createWritable();
		} catch (error) {
			throw new FetchIntoError({ kind: 'storage' }, { cause: error });
		}
		try {
			const written = await streamFetch(
				// Bound: an unbound `fetch` called as a method throws "Illegal invocation".
				(...args) => fetch(...args),
				url,
				signal,
				(chunk) => writable.write(chunk as BufferSource),
				onProgress,
			);
			try {
				await writable.close();
			} catch (error) {
				throw new FetchIntoError({ kind: 'storage' }, { cause: error });
			}
			return written;
		} catch (error) {
			// `getFileHandle({ create: true })` already left an empty file. Remove it
			// so a failed call leaves nothing under the key, as the contract says.
			await writable.abort().catch(() => {});
			await dir.removeEntry(name).catch(() => {});
			throw error;
		}
	}

	async getUrl(key: string): Promise<string> {
		const dir = await this.#directory();
		const handle = await dir.getFileHandle(fileName(key));
		return URL.createObjectURL(await handle.getFile());
	}

	async delete(key: string): Promise<void> {
		const dir = await this.#directory();
		try {
			await dir.removeEntry(fileName(key));
		} catch (error) {
			// Deleting what is already gone is not a failure.
			if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error;
		}
	}

	async has(key: string): Promise<boolean> {
		const dir = await this.#directory();
		try {
			await dir.getFileHandle(fileName(key));
			return true;
		} catch {
			return false;
		}
	}

	/**
	 * Every file in the directory. A file is created under its key's name before
	 * its bytes arrive, so this includes in-flight downloads and the stubs of
	 * killed ones; read it before the queue starts.
	 */
	async keys(): Promise<string[]> {
		const dir = await this.#directory();
		const keys: string[] = [];
		for await (const handle of (dir as IterableDirectory).values()) {
			if (handle.kind === 'file') keys.push(keyOf(handle.name));
		}
		return keys;
	}

	async usage(): Promise<number> {
		const dir = await this.#directory();
		let total = 0;
		for await (const handle of (dir as IterableDirectory).values()) {
			if (handle.kind === 'file') total += (await handle.getFile()).size;
		}
		return total;
	}

	/** Walks the directory rather than the records, so stubs of killed downloads go too. */
	async clear(): Promise<void> {
		const dir = await this.#directory();
		const names: string[] = [];
		for await (const handle of (dir as IterableDirectory).values()) names.push(handle.name);
		// Collected first: removing entries while iterating can skip some.
		for (const name of names) await dir.removeEntry(name, { recursive: true });
	}
}

/**
 * TypeScript's DOM lib only types directory iteration under
 * `DOM.AsyncIterable`, which SvelteKit's generated config does not include.
 */
type IterableDirectory = FileSystemDirectoryHandle & {
	values(): AsyncIterable<FileSystemFileHandle | FileSystemDirectoryHandle>;
};

/** Keys carry a `:` (`track:{uuid}`); encoding keeps any key a valid file name. */
function fileName(key: string): string {
	return encodeURIComponent(key);
}

/** The key a file name was made from by `fileName()`. */
function keyOf(name: string): string {
	return decodeURIComponent(name);
}
