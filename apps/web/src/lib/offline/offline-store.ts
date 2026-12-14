import type {
	CoverRecord,
	DownloadGroupRecord,
	DownloadRecord,
	OutboxEntry,
	StoredOutboxEntry,
} from './records';

/**
 * Where offline metadata lives. Consumers take this interface, never an
 * implementation, so the download queue and the player are tested against
 * `MemoryOfflineStore` while the browser gets `IdbOfflineStore`.
 *
 * Reads of an unknown key resolve `null`, never `undefined`.
 */
export interface OfflineStore {
	getDownload(trackId: string): Promise<DownloadRecord | null>;
	putDownload(record: DownloadRecord): Promise<void>;
	deleteDownload(trackId: string): Promise<void>;
	listDownloads(): Promise<DownloadRecord[]>;
	getGroup(id: string): Promise<DownloadGroupRecord | null>;
	putGroup(group: DownloadGroupRecord): Promise<void>;
	deleteGroup(id: string): Promise<void>;
	listGroups(): Promise<DownloadGroupRecord[]>;
	getCover(key: string): Promise<Blob | null>;
	putCover(record: CoverRecord): Promise<void>;
	deleteCover(key: string): Promise<void>;
	/** Deletes every download record, group and cover. The outbox is not touched. */
	clearLibrary(): Promise<void>;
	/** Queues an entry and resolves its id. */
	addOutboxEntry(entry: OutboxEntry): Promise<number>;
	/** One account's entries, oldest first. Every other account's are left out. */
	listOutbox(account: string): Promise<StoredOutboxEntry[]>;
	deleteOutboxEntry(id: number): Promise<void>;
	/** How many entries wait, every account's together. */
	countOutbox(): Promise<number>;
	/** Deletes every account's entries, as moving to a different Server does. The library is not touched. */
	clearOutbox(): Promise<void>;
}
