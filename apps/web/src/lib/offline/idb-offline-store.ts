import type { OfflineStore } from './offline-store';
import type {
	CoverRecord,
	DownloadGroupRecord,
	DownloadRecord,
	OutboxEntry,
	StoredOutboxEntry,
} from './records';

export const DB_NAME = 'amaterasu-offline';
export const DB_VERSION = 1;

const DOWNLOADS = 'downloads';
const GROUPS = 'download_groups';
const COVERS = 'covers';
// Created in v1, before anything wrote to it, so the Outbox shipped without a
// version bump and an upgrade path: the IndexedDB equivalent of a
// backward-compatible migration. Its autoincrement key orders entries.
const OUTBOX = 'outbox';

function openDatabase(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, DB_VERSION);
		request.onupgradeneeded = () => {
			const db = request.result;
			if (!db.objectStoreNames.contains(DOWNLOADS)) {
				db.createObjectStore(DOWNLOADS, { keyPath: 'trackId' });
			}
			if (!db.objectStoreNames.contains(GROUPS)) {
				db.createObjectStore(GROUPS, { keyPath: 'id' });
			}
			if (!db.objectStoreNames.contains(COVERS)) {
				db.createObjectStore(COVERS, { keyPath: 'key' });
			}
			if (!db.objectStoreNames.contains(OUTBOX)) {
				db.createObjectStore(OUTBOX, { keyPath: 'id', autoIncrement: true });
			}
		};
		request.onsuccess = () => {
			const db = request.result;
			// Step aside when another tab opens a newer version, or that tab's
			// upgrade stays blocked for as long as this one is open.
			db.onversionchange = () => db.close();
			resolve(db);
		};
		request.onerror = () => reject(request.error);
	});
}

/**
 * `OfflineStore` over IndexedDB.
 *
 * Browser-only and without a unit test: vitest runs in node, which has no
 * `indexedDB`, and the repo carries no fake for it. svelte-check proves the
 * types line up; the offline checklist proves the behaviour.
 */
export class IdbOfflineStore implements OfflineStore {
	#db: Promise<IDBDatabase> | null = null;

	#open(): Promise<IDBDatabase> {
		// One connection shared by every call, opened on first use. A failed open
		// is forgotten so the next call can try again.
		this.#db ??= openDatabase().catch((error) => {
			this.#db = null;
			throw error;
		});
		return this.#db;
	}

	/**
	 * Runs `work` in one transaction and resolves with its request's result once
	 * the transaction commits, not merely when the request succeeds: a put is
	 * not durable until `oncomplete`.
	 */
	async #run<T>(
		storeName: string,
		mode: IDBTransactionMode,
		work: (store: IDBObjectStore) => IDBRequest<T>,
	): Promise<T> {
		const db = await this.#open();
		return new Promise((resolve, reject) => {
			const tx = db.transaction(storeName, mode);
			const request = work(tx.objectStore(storeName));
			tx.oncomplete = () => resolve(request.result);
			tx.onerror = () => reject(tx.error);
			tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
		});
	}

	async getDownload(trackId: string): Promise<DownloadRecord | null> {
		const found = await this.#run<DownloadRecord | undefined>(DOWNLOADS, 'readonly', (s) =>
			s.get(trackId),
		);
		return found ?? null;
	}

	async putDownload(record: DownloadRecord): Promise<void> {
		await this.#run(DOWNLOADS, 'readwrite', (s) => s.put(record));
	}

	async deleteDownload(trackId: string): Promise<void> {
		await this.#run(DOWNLOADS, 'readwrite', (s) => s.delete(trackId));
	}

	listDownloads(): Promise<DownloadRecord[]> {
		return this.#run<DownloadRecord[]>(DOWNLOADS, 'readonly', (s) => s.getAll());
	}

	async getGroup(id: string): Promise<DownloadGroupRecord | null> {
		const found = await this.#run<DownloadGroupRecord | undefined>(GROUPS, 'readonly', (s) =>
			s.get(id),
		);
		return found ?? null;
	}

	async putGroup(group: DownloadGroupRecord): Promise<void> {
		await this.#run(GROUPS, 'readwrite', (s) => s.put(group));
	}

	async deleteGroup(id: string): Promise<void> {
		await this.#run(GROUPS, 'readwrite', (s) => s.delete(id));
	}

	listGroups(): Promise<DownloadGroupRecord[]> {
		return this.#run<DownloadGroupRecord[]>(GROUPS, 'readonly', (s) => s.getAll());
	}

	async getCover(key: string): Promise<Blob | null> {
		const found = await this.#run<CoverRecord | undefined>(COVERS, 'readonly', (s) => s.get(key));
		return found?.blob ?? null;
	}

	async putCover(record: CoverRecord): Promise<void> {
		await this.#run(COVERS, 'readwrite', (s) => s.put(record));
	}

	async deleteCover(key: string): Promise<void> {
		await this.#run(COVERS, 'readwrite', (s) => s.delete(key));
	}

	/**
	 * One transaction over the three library stores, so a clear lands whole or
	 * not at all. The outbox is left out of its scope, so it cannot be touched.
	 */
	async clearLibrary(): Promise<void> {
		const db = await this.#open();
		await new Promise<void>((resolve, reject) => {
			const tx = db.transaction([DOWNLOADS, GROUPS, COVERS], 'readwrite');
			for (const name of [DOWNLOADS, GROUPS, COVERS]) tx.objectStore(name).clear();
			tx.oncomplete = () => resolve();
			tx.onerror = () => reject(tx.error);
			tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
		});
	}

	async addOutboxEntry(entry: OutboxEntry): Promise<number> {
		// The store has no index on `account`, since adding one needs a version
		// bump. An entry carries no `id`, so the autoincrement key assigns one.
		return (await this.#run(OUTBOX, 'readwrite', (s) => s.add(entry))) as number;
	}

	/** Every account's entries come back in key order, oldest first, and are filtered here. */
	async listOutbox(account: string): Promise<StoredOutboxEntry[]> {
		const all = await this.#run<StoredOutboxEntry[]>(OUTBOX, 'readonly', (s) => s.getAll());
		return all.filter((e) => e.account === account);
	}

	async deleteOutboxEntry(id: number): Promise<void> {
		await this.#run(OUTBOX, 'readwrite', (s) => s.delete(id));
	}

	countOutbox(): Promise<number> {
		return this.#run<number>(OUTBOX, 'readonly', (s) => s.count());
	}

	async clearOutbox(): Promise<void> {
		await this.#run(OUTBOX, 'readwrite', (s) => s.clear());
	}
}
