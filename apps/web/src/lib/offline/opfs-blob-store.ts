import type { BlobStore } from './blob-store';

const DIRECTORY = 'downloads';

/**
 * `BlobStore` over the Origin Private File System: one file per key, written
 * as a stream so a whole album never sits in memory.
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

	async put(
		key: string,
		body: ReadableStream<Uint8Array>,
		onProgress: (bytes: number) => void,
	): Promise<void> {
		const dir = await this.#directory();
		const name = fileName(key);
		const reader = body.getReader();
		let writable: FileSystemWritableFileStream | null = null;
		let written = 0;
		try {
			const handle = await dir.getFileHandle(name, { create: true });
			writable = await handle.createWritable();
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				await writable.write(value as BufferSource);
				written += value.byteLength;
				onProgress(written);
			}
			await writable.close();
		} catch (error) {
			// `getFileHandle({ create: true })` already left an empty file. Remove it
			// so a failed write leaves nothing under the key, as the contract says.
			await writable?.abort().catch(() => {});
			await dir.removeEntry(name).catch(() => {});
			// Stop pulling the network body we will never store.
			await reader.cancel(error).catch(() => {});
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
