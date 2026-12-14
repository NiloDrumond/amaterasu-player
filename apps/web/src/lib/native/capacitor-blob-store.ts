/**
 * The app's `BlobStore`: downloads go straight to `Directory.Data` through
 * `@capacitor/file-transfer`, so no audio byte crosses the WebView bridge, and
 * play back from a `convertFileSrc()` URL, which the shell serves with Range
 * support for seeking.
 *
 * Both plugins are read off the global the shell injects (`capacitorPlugin`),
 * never imported, so the browser bundle carries no plugin code. Neither npm
 * package adds JS the raw plugin objects lack: their entry points only call
 * `registerPlugin` and set up Synapse (an OutSystems bridge this app does not
 * use). Progress comes from the raw `addListener`, and errors from the bridge
 * carry the plugin's `code` and `data`.
 *
 * Selected by the offline storage factory in the app only. No unit tests, like
 * `OpfsBlobStore`: checked on a phone in the capacitor-shell checklist.
 */
import {
	FetchIntoError,
	untilAborted,
	type BlobStore,
	type FetchIntoFailure,
} from '$lib/offline/blob-store';
import { capacitorPlugin, convertFileSrc } from '$lib/platform';

/** `Directory.Data`: the app's private files, removed with the app. */
const DATA = 'DATA';
const DIRECTORY = 'downloads';
/** Marks a download still in flight, or one killed before it completed. */
const TEMP_SUFFIX = '.part';

/** The subset of `@capacitor/filesystem` used here. */
interface FilesystemPlugin {
	mkdir(options: { path: string; directory: string; recursive?: boolean }): Promise<void>;
	readdir(options: { path: string; directory: string }): Promise<{ files: FileInfo[] }>;
	stat(options: { path: string; directory: string }): Promise<FileInfo>;
	getUri(options: { path: string; directory: string }): Promise<{ uri: string }>;
	rename(options: { from: string; to: string; directory: string }): Promise<void>;
	deleteFile(options: { path: string; directory: string }): Promise<void>;
	rmdir(options: { path: string; directory: string; recursive?: boolean }): Promise<void>;
}

interface FileInfo {
	name: string;
	type: 'file' | 'directory';
	size: number;
	uri: string;
}

/** The subset of `@capacitor/file-transfer` used here. */
interface FileTransferPlugin {
	downloadFile(options: { url: string; path: string; progress?: boolean }): Promise<unknown>;
	/**
	 * Plugin-wide: one event stream for every transfer, told apart by `url`. The
	 * injected proxy returns the handle itself, the npm wrapper a promise of it.
	 */
	addListener(
		event: 'progress',
		listener: (status: ProgressStatus) => void,
	): ListenerHandle | Promise<ListenerHandle>;
}

interface ProgressStatus {
	type: 'download' | 'upload';
	url: string;
	bytes: number;
	contentLength: number;
	lengthComputable: boolean;
}

interface ListenerHandle {
	remove(): Promise<void> | void;
}

/** `OS-PLUG-FILE-0008`: the file or directory does not exist. */
const FILE_DOES_NOT_EXIST = 'OS-PLUG-FILE-0008';
/** `OS-PLUG-FLTR-0009` (304) and `-0010` (any other status): the server answered with an error. */
const TRANSFER_HTTP_ERRORS = new Set(['OS-PLUG-FLTR-0009', 'OS-PLUG-FLTR-0010']);
/** What Android says when a write runs out of room. */
const NO_SPACE = /ENOSPC|No space left/i;

/**
 * Classifies a rejection of `FileTransfer.downloadFile`. The plugin names HTTP
 * errors; a full disk shows only in the native exception's text. Anything else
 * it does not let us tell apart (connection refused, a dropped body, a timeout,
 * an unknown error) counts as a network failure, so the queue retries it and
 * then gives up.
 */
export function classifyTransferError(error: unknown): FetchIntoFailure {
	const { code, message, data } = (error ?? {}) as {
		code?: unknown;
		message?: unknown;
		data?: { httpStatus?: unknown; exception?: unknown; message?: unknown };
	};
	if (typeof code === 'string' && TRANSFER_HTTP_ERRORS.has(code)) {
		const status = data?.httpStatus;
		if (typeof status === 'number') return { kind: 'http', status };
	}
	const text = [message, data?.message, data?.exception].filter((t) => typeof t === 'string');
	if (text.some((t) => NO_SPACE.test(t as string))) return { kind: 'storage' };
	return { kind: 'network' };
}

function plugins(): { fs: FilesystemPlugin; transfer: FileTransferPlugin } {
	const fs = capacitorPlugin<FilesystemPlugin>('Filesystem');
	const transfer = capacitorPlugin<FileTransferPlugin>('FileTransfer');
	if (!fs || !transfer)
		throw new Error('The Filesystem and FileTransfer plugins are not in this build');
	return { fs, transfer };
}

export class CapacitorBlobStore implements BlobStore {
	#ready: Promise<FilesystemPlugin> | null = null;

	/**
	 * The Filesystem plugin, once the downloads directory exists and the
	 * temporary files a killed download left are gone. Done once per launch,
	 * before any other operation of the store runs: nothing is in flight yet, so
	 * every temporary file found is a leftover.
	 */
	#filesystem(): Promise<FilesystemPlugin> {
		this.#ready ??= (async () => {
			const { fs } = plugins();
			let files: FileInfo[];
			try {
				files = (await fs.readdir({ path: DIRECTORY, directory: DATA })).files;
			} catch {
				await fs.mkdir({ path: DIRECTORY, directory: DATA, recursive: true });
				files = [];
			}
			for (const file of files) {
				if (file.type === 'file' && file.name.endsWith(TEMP_SUFFIX)) {
					await discard(fs, pathOf(file.name));
				}
			}
			return fs;
		})().catch((error) => {
			this.#ready = null;
			throw error;
		});
		return this.#ready;
	}

	async fetchInto(
		key: string,
		url: string,
		signal: AbortSignal,
		onProgress: (bytes: number, total: number | null) => void,
	): Promise<number> {
		const aborted = () => new FetchIntoError({ kind: 'abort' }, { cause: signal.reason });
		if (signal.aborted) throw aborted();

		const temp = pathOf(`${fileName(key)}.${crypto.randomUUID()}${TEMP_SUFFIX}`);
		const final = pathOf(fileName(key));
		let fs: FilesystemPlugin;
		let transfer: FileTransferPlugin;
		let target: string;
		try {
			fs = await this.#filesystem();
			transfer = plugins().transfer;
			target = (await fs.getUri({ path: temp, directory: DATA })).uri;
		} catch (error) {
			throw new FetchIntoError({ kind: 'storage' }, { cause: error });
		}
		if (signal.aborted) throw aborted();

		const listening = Promise.resolve(
			transfer.addListener('progress', (status) => {
				if (status.type !== 'download' || status.url !== url) return;
				onProgress(status.bytes, status.lengthComputable ? status.contentLength : null);
			}),
		);
		const stopListening = () => listening.then((handle) => handle.remove()).catch(() => {});

		const download = transfer.downloadFile({ url, path: target, progress: true });
		try {
			await untilAborted(download, signal);
		} catch (error) {
			if (signal.aborted) {
				// The plugin cannot cancel a transfer: it runs on, so its temporary
				// file is deleted once it ends, however it ends. Its progress is no
				// longer this call's to report.
				void stopListening();
				void download.catch(() => {}).finally(() => discard(fs, temp));
				throw aborted();
			}
			await stopListening();
			await discard(fs, temp);
			throw new FetchIntoError(classifyTransferError(error), { cause: error });
		}
		await stopListening();

		let size: number;
		try {
			size = (await fs.stat({ path: temp, directory: DATA })).size;
			// A rename onto an existing file is not guaranteed to replace it.
			await deleteIfPresent(fs, final);
			await fs.rename({ from: temp, to: final, directory: DATA });
		} catch (error) {
			await discard(fs, temp);
			throw new FetchIntoError({ kind: 'storage' }, { cause: error });
		}
		if (signal.aborted) {
			await discard(fs, final);
			throw aborted();
		}
		onProgress(size, size);
		return size;
	}

	/** A `convertFileSrc()` URL, not an object URL: revoking it is a no-op. */
	async getUrl(key: string): Promise<string> {
		const fs = await this.#filesystem();
		const { uri } = await fs.stat({ path: pathOf(fileName(key)), directory: DATA });
		return convertFileSrc(uri);
	}

	async delete(key: string): Promise<void> {
		await deleteIfPresent(await this.#filesystem(), pathOf(fileName(key)));
	}

	async has(key: string): Promise<boolean> {
		const fs = await this.#filesystem();
		try {
			await fs.stat({ path: pathOf(fileName(key)), directory: DATA });
			return true;
		} catch {
			return false;
		}
	}

	/** Completed files only: a download writes under a temporary name until it completes. */
	async keys(): Promise<string[]> {
		return (await this.#list())
			.filter((file) => file.type === 'file' && !file.name.endsWith(TEMP_SUFFIX))
			.map((file) => keyOf(file.name));
	}

	/** Temporary files included: they take space as well. */
	async usage(): Promise<number> {
		let total = 0;
		for (const file of await this.#list()) if (file.type === 'file') total += file.size;
		return total;
	}

	/** Walks the directory rather than the records, so temporary files go too. */
	async clear(): Promise<void> {
		const fs = await this.#filesystem();
		for (const file of await this.#list()) {
			if (file.type === 'directory') {
				await fs.rmdir({ path: pathOf(file.name), directory: DATA, recursive: true });
			} else {
				await deleteIfPresent(fs, pathOf(file.name));
			}
		}
	}

	async #list(): Promise<FileInfo[]> {
		const fs = await this.#filesystem();
		return (await fs.readdir({ path: DIRECTORY, directory: DATA })).files;
	}
}

/** Deleting what is already gone is not a failure. */
async function deleteIfPresent(fs: FilesystemPlugin, path: string): Promise<void> {
	try {
		await fs.deleteFile({ path, directory: DATA });
	} catch (error) {
		if ((error as { code?: unknown })?.code !== FILE_DOES_NOT_EXIST) throw error;
	}
}

/**
 * Removes what a failed call left, never rejecting: the failure being reported
 * matters more. A file that cannot be removed now goes at the next launch
 * (temporary) or with orphan reconciliation (completed).
 */
async function discard(fs: FilesystemPlugin, path: string): Promise<void> {
	await deleteIfPresent(fs, path).catch(() => {});
}

function pathOf(name: string): string {
	return `${DIRECTORY}/${name}`;
}

/**
 * Keys carry a `:` (`track:{uuid}`). Percent-encoded, then `%` swapped for `~`
 * (itself encoded first, so the mapping reverses): the file name then has no
 * `%` for the shell's file server to decode on the way to `<audio>`.
 */
function fileName(key: string): string {
	return encodeURIComponent(key).replaceAll('~', '%7E').replaceAll('%', '~');
}

/** The key a file name was made from by `fileName()`. */
function keyOf(name: string): string {
	return decodeURIComponent(name.replaceAll('~', '%'));
}
