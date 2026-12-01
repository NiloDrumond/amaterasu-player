/**
 * Where downloaded audio bytes live. The browser gets `OpfsBlobStore`; the
 * packaged app will get a Capacitor filesystem store behind this same
 * interface, which is what keeps the PWA and the APK one codebase.
 *
 * The contract every implementation keeps: a `put` that fails or is aborted
 * part-way leaves nothing under its key. The download queue relies on that to
 * keep an interrupted track re-downloadable rather than half-present.
 */
export interface BlobStore {
	/** Streams `body` under `key`. `onProgress` receives cumulative bytes written. */
	put(
		key: string,
		body: ReadableStream<Uint8Array>,
		onProgress: (bytes: number) => void,
	): Promise<void>;
	/** An object URL for the stored bytes. The caller owns revoking it. */
	getUrl(key: string): Promise<string>;
	delete(key: string): Promise<void>;
	has(key: string): Promise<boolean>;
	/** Total bytes stored across every key. */
	usage(): Promise<number>;
	/** Deletes everything stored, whatever its key, including what no record knows. */
	clear(): Promise<void>;
}

/** An in-memory `BlobStore`. A test double; the app never selects it. */
export class MemoryBlobStore implements BlobStore {
	#entries = new Map<string, Uint8Array[]>();

	async put(
		key: string,
		body: ReadableStream<Uint8Array>,
		onProgress: (bytes: number) => void,
	): Promise<void> {
		// Chunks collect locally and only land in the map once the stream ends,
		// so a stream that errors part-way stores nothing.
		const chunks: Uint8Array[] = [];
		let written = 0;
		const reader = body.getReader();
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			chunks.push(value);
			written += value.byteLength;
			onProgress(written);
		}
		this.#entries.set(key, chunks);
	}

	async getUrl(key: string): Promise<string> {
		const chunks = this.#entries.get(key);
		if (!chunks) throw new Error(`No blob stored under ${key}`);
		return URL.createObjectURL(new Blob(chunks as BlobPart[]));
	}

	async delete(key: string): Promise<void> {
		this.#entries.delete(key);
	}

	async has(key: string): Promise<boolean> {
		return this.#entries.has(key);
	}

	async usage(): Promise<number> {
		let total = 0;
		for (const chunks of this.#entries.values()) {
			for (const chunk of chunks) total += chunk.byteLength;
		}
		return total;
	}

	async clear(): Promise<void> {
		this.#entries.clear();
	}
}
