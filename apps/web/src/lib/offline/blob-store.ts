/**
 * Where downloaded audio bytes live. The browser gets `OpfsBlobStore`; the
 * packaged app gets `CapacitorBlobStore` behind this same interface, which is
 * what keeps the PWA and the APK one codebase.
 *
 * The store does the fetch itself, so a native store can download straight
 * to disk without the bytes crossing the WebView bridge.
 *
 * The contract every implementation keeps: a `fetchInto` that fails or is
 * aborted part-way leaves nothing under its key, and rejects with a
 * `FetchIntoError` saying why. The download queue relies on the first to keep
 * an interrupted track re-downloadable rather than half-present, and on the
 * second to decide whether to retry.
 */
export interface BlobStore {
	/**
	 * Fetches `url` and stores its body under `key`, resolving the number of
	 * bytes stored. `onProgress` receives cumulative bytes written and the
	 * expected total, `null` when the response did not say.
	 */
	fetchInto(
		key: string,
		url: string,
		signal: AbortSignal,
		onProgress: (bytes: number, total: number | null) => void,
	): Promise<number>;
	/**
	 * A URL `<audio>` can play the stored bytes from. In the browser an object
	 * URL the caller owns revoking; in the app a file URL, for which revoking
	 * is a no-op.
	 */
	getUrl(key: string): Promise<string>;
	delete(key: string): Promise<void>;
	has(key: string): Promise<boolean>;
	/**
	 * The keys of completed blobs. A store that writes under the key as bytes
	 * arrive also lists in-flight downloads and the leftovers of a killed one,
	 * so this is read before the queue starts, when nothing is in flight.
	 */
	keys(): Promise<string[]>;
	/** Total bytes stored across every key. */
	usage(): Promise<number>;
	/** Deletes everything stored, whatever its key, including what no record knows. */
	clear(): Promise<void>;
}

/**
 * Why a `fetchInto` failed:
 * - `http`: the server answered with a status that is not a success
 * - `network`: no response, or the connection dropped part-way through the body
 * - `storage`: the bytes could not be written
 * - `abort`: the signal fired
 */
export type FetchIntoFailure =
	| { kind: 'http'; status: number }
	| { kind: 'network' }
	| { kind: 'storage' }
	| { kind: 'abort' };

/** The rejection of every failed `fetchInto`, carrying its classification. */
export class FetchIntoError extends Error {
	readonly failure: FetchIntoFailure;

	constructor(failure: FetchIntoFailure, options?: { cause?: unknown }) {
		const detail = failure.kind === 'http' ? `HTTP ${failure.status}` : failure.kind;
		super(`Download failed: ${detail}`, options);
		this.name = 'FetchIntoError';
		this.failure = failure;
	}
}

/** The rejection of a `fetchInto` whose signal fired, carrying the abort reason. */
export function abortedFetchInto(signal: AbortSignal): FetchIntoError {
	return new FetchIntoError({ kind: 'abort' }, { cause: signal.reason });
}

/**
 * The fetch-and-stream a web `BlobStore` shares: fetches `url` and hands each
 * chunk of the body to `write`, classifying any failure as `fetchInto` must.
 * Resolves the bytes written. Removing what `write` left after a rejection is
 * the caller's part of the contract.
 */
export async function streamFetch(
	fetch: typeof globalThis.fetch,
	url: string,
	signal: AbortSignal,
	write: (chunk: Uint8Array) => Promise<void> | void,
	onProgress: (bytes: number, total: number | null) => void,
): Promise<number> {
	if (signal.aborted) throw abortedFetchInto(signal);

	let response: Response;
	try {
		response = await untilAborted(fetch(url, { signal }), signal);
	} catch (error) {
		throw signal.aborted
			? abortedFetchInto(signal)
			: new FetchIntoError({ kind: 'network' }, { cause: error });
	}
	if (!response.ok || !response.body) {
		// Released, so a retry does not leave the failed answer's connection open.
		await response.body?.cancel().catch(() => {});
		throw new FetchIntoError({ kind: 'http', status: response.status });
	}

	const total = Number(response.headers.get('Content-Length')) || null;
	const reader = response.body.getReader();
	let written = 0;
	try {
		for (;;) {
			let chunk: ReadableStreamReadResult<Uint8Array>;
			try {
				chunk = await untilAborted(reader.read(), signal);
			} catch (error) {
				throw signal.aborted
					? abortedFetchInto(signal)
					: new FetchIntoError({ kind: 'network' }, { cause: error });
			}
			if (chunk.done) break;
			try {
				await write(chunk.value);
			} catch (error) {
				throw signal.aborted
					? abortedFetchInto(signal)
					: new FetchIntoError({ kind: 'storage' }, { cause: error });
			}
			written += chunk.value.byteLength;
			onProgress(written, total);
			if (signal.aborted) throw abortedFetchInto(signal);
		}
	} catch (error) {
		// Stop pulling a body that will never be stored.
		await reader.cancel(error).catch(() => {});
		throw error;
	}
	return written;
}

/** `promise`, or a rejection as soon as `signal` aborts, whichever comes first. */
export function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
	if (signal.aborted) return Promise.reject(signal.reason);
	return new Promise<T>((resolve, reject) => {
		const onAbort = () => reject(signal.reason);
		signal.addEventListener('abort', onAbort, { once: true });
		promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
	});
}

/** An in-memory `BlobStore`. A test double; the app never selects it. */
export class MemoryBlobStore implements BlobStore {
	#entries = new Map<string, Uint8Array[]>();
	#fetch: typeof globalThis.fetch;

	/** `fetch` is what `fetchInto` downloads with; without one, every fetch fails. */
	constructor(fetch?: typeof globalThis.fetch) {
		this.#fetch = fetch ?? (() => Promise.reject(new TypeError('No fetch given')));
	}

	async fetchInto(
		key: string,
		url: string,
		signal: AbortSignal,
		onProgress: (bytes: number, total: number | null) => void,
	): Promise<number> {
		// Chunks collect locally and only land in the map once the body ends,
		// so a call that fails part-way stores nothing.
		const chunks: Uint8Array[] = [];
		const written = await streamFetch(
			this.#fetch,
			url,
			signal,
			(chunk) => {
				chunks.push(chunk);
			},
			onProgress,
		);
		this.#entries.set(key, chunks);
		return written;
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

	async keys(): Promise<string[]> {
		return [...this.#entries.keys()];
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
