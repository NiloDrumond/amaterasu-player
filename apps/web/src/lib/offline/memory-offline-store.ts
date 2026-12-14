import type { OfflineStore } from './offline-store';
import type {
	CoverRecord,
	DownloadGroupRecord,
	DownloadRecord,
	OutboxEntry,
	StoredOutboxEntry,
} from './records';

/**
 * An `OfflineStore` over plain `Map`s.
 *
 * A test double, not a fallback: the app never selects it. A browser without
 * IndexedDB has nowhere durable to put a download, and pretending otherwise
 * would show tracks as downloaded that vanish on reload.
 */
export class MemoryOfflineStore implements OfflineStore {
	#downloads = new Map<string, DownloadRecord>();
	#groups = new Map<string, DownloadGroupRecord>();
	#covers = new Map<string, Blob>();
	// A Map iterates in insertion order, so with ids that only grow it lists
	// oldest first, as the autoincrement key does in IndexedDB.
	#outbox = new Map<number, StoredOutboxEntry>();
	#nextOutboxId = 1;

	async getDownload(trackId: string): Promise<DownloadRecord | null> {
		return this.#downloads.get(trackId) ?? null;
	}

	async putDownload(record: DownloadRecord): Promise<void> {
		this.#downloads.set(record.trackId, record);
	}

	async deleteDownload(trackId: string): Promise<void> {
		this.#downloads.delete(trackId);
	}

	async listDownloads(): Promise<DownloadRecord[]> {
		return [...this.#downloads.values()];
	}

	async getGroup(id: string): Promise<DownloadGroupRecord | null> {
		return this.#groups.get(id) ?? null;
	}

	async putGroup(group: DownloadGroupRecord): Promise<void> {
		this.#groups.set(group.id, group);
	}

	async deleteGroup(id: string): Promise<void> {
		this.#groups.delete(id);
	}

	async listGroups(): Promise<DownloadGroupRecord[]> {
		return [...this.#groups.values()];
	}

	async getCover(key: string): Promise<Blob | null> {
		return this.#covers.get(key) ?? null;
	}

	async putCover(record: CoverRecord): Promise<void> {
		this.#covers.set(record.key, record.blob);
	}

	async deleteCover(key: string): Promise<void> {
		this.#covers.delete(key);
	}

	async clearLibrary(): Promise<void> {
		this.#downloads.clear();
		this.#groups.clear();
		this.#covers.clear();
	}

	async addOutboxEntry(entry: OutboxEntry): Promise<number> {
		const id = this.#nextOutboxId++;
		this.#outbox.set(id, { ...entry, id });
		return id;
	}

	async listOutbox(account: string): Promise<StoredOutboxEntry[]> {
		return [...this.#outbox.values()].filter((e) => e.account === account);
	}

	async deleteOutboxEntry(id: number): Promise<void> {
		this.#outbox.delete(id);
	}

	async countOutbox(): Promise<number> {
		return this.#outbox.size;
	}

	async clearOutbox(): Promise<void> {
		this.#outbox.clear();
	}
}
