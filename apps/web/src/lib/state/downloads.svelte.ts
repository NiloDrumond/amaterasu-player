import type { TrackResponse } from '$lib/bindings/response/track/track-response';
import type { TranscodeProfile } from '$lib/bindings/response/transcode/transcode-profile';
import { mediaUrl } from '$lib/config';
import type { BlobStore } from '$lib/offline/blob-store';
import { getOfflineStorage } from '$lib/offline/offline-storage';
import { albumCoverKey } from '$lib/offline/resolve-cover-url';
import type { OfflineStore } from '$lib/offline/offline-store';
import type { DownloadStatus } from '$lib/offline/records';
import { requestPersistentStorage } from './storage-persistence';

export type DownloadDeps = {
	store: OfflineStore;
	blobs: BlobStore;
	fetch: typeof fetch;
	requestPersistence: () => Promise<boolean>;
	/** Waits `ms` milliseconds; injected so tests need not wait out the backoff. */
	delay: (ms: number) => Promise<void>;
};

const MAX_CONCURRENT = 2;
/** Waits before each retry; its length is the number of retries. */
const RETRY_DELAYS_MS = [2000, 4000, 8000];
// Transcode selection is a later plan; the record carries the profile so it
// can vary without a schema change.
const PROFILE: TranscodeProfile = 'original';

type Job = { track: TrackResponse; groupId: string | null };

/**
 * The download queue: fetches tracks to the device, at most two at a time, and
 * records each one once its bytes have landed.
 *
 * Dependencies are injected, as `Connectivity`'s source is, so the queue is
 * tested against in-memory stores; `getDownloads()` is the only place that
 * reaches for the real ones.
 */
export class Downloads {
	/** Fraction downloaded, 0..1, per track id. */
	progress = $state<Record<string, number>>({});
	/**
	 * Goes up each time the store's contents change. The store is not reactive, so
	 * a page that renders from it reads this to know when to read again.
	 */
	changes = $state(0);

	#statuses = $state<Record<string, DownloadStatus>>({});
	#deps: DownloadDeps;
	#pending: Job[] = [];
	#active = 0;
	#persistence: Promise<boolean> | null = null;
	/** Cover stores in flight, by key. Bookkeeping, never rendered. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	#covers = new Map<string, Promise<boolean>>();

	constructor(deps: DownloadDeps) {
		this.#deps = deps;
		void this.#hydrate();
	}

	/** Learns what earlier sessions downloaded, so their buttons read `done`. */
	async #hydrate(): Promise<void> {
		let records;
		try {
			records = await this.#deps.store.listDownloads();
		} catch {
			// Unreadable storage leaves every track undownloaded, which is what it is.
			return;
		}
		for (const record of records) {
			// A status set since construction is newer than what the store held.
			this.#statuses[record.trackId] ??= record.status;
		}
	}

	statusOf(trackId: string): DownloadStatus | null {
		return this.#statuses[trackId] ?? null;
	}

	/** Never downloaded, or failed: the states a download can start from. */
	canDownload(trackId: string): boolean {
		const status = this.statusOf(trackId);
		return status === null || status === 'error';
	}

	/**
	 * What a set of tracks adds up to: `downloading` while any is unfinished,
	 * then `error` if any failed, `done` once all are, and `null` when some are
	 * still to start.
	 */
	statusOfAll(trackIds: string[]): DownloadStatus | null {
		if (trackIds.some((id) => this.#isActive(id))) return 'downloading';
		const statuses = trackIds.map((id) => this.statusOf(id));
		if (statuses.includes('error')) return 'error';
		if (statuses.length === 0 || statuses.includes(null)) return null;
		return 'done';
	}

	/** Tracks queued or running. */
	get activeIds(): string[] {
		return Object.keys(this.#statuses).filter((id) => this.#isActive(id));
	}

	/**
	 * How far along a set of tracks is, 0..1, or `null` when none of them is
	 * queued or running. Finished tracks count whole, so a group's bar does not
	 * start again from nothing on a resume.
	 */
	progressOfAll(trackIds: string[]): number | null {
		if (!trackIds.some((id) => this.#isActive(id))) return null;
		const finished = trackIds.reduce(
			(sum, id) => sum + (this.statusOf(id) === 'done' ? 1 : (this.progress[id] ?? 0)),
			0,
		);
		return finished / trackIds.length;
	}

	#isActive(trackId: string): boolean {
		const status = this.statusOf(trackId);
		return status === 'queued' || status === 'downloading';
	}

	enqueueTrack(track: TrackResponse, groupId?: string): void {
		if (!this.canDownload(track.id)) return;
		this.#statuses[track.id] = 'queued';
		this.#pending.push({ track, groupId: groupId ?? null });
		this.#pump();
	}

	/**
	 * Downloads every track of an album and records them as a group. Tracks
	 * already on the device are not fetched again, but stay members of the group.
	 */
	enqueueAlbum(
		albumId: string,
		name: string,
		tracks: TrackResponse[],
		coverUrl: string | null,
	): void {
		// The album's cover key doubles as its group id.
		const groupId = albumCoverKey(albumId);
		const trackIds = tracks.map((track) => track.id);
		for (const track of tracks) this.enqueueTrack(track, groupId);
		void this.#saveGroup(groupId, name, trackIds, coverUrl);
	}

	async remove(trackId: string): Promise<void> {
		const { store, blobs } = this.#deps;
		const record = await store.getDownload(trackId);
		// Bytes first: a record left behind by a failed blob delete can be removed
		// again, but bytes left behind by a deleted record are orphaned for good.
		await blobs.delete(record?.blobKey ?? blobKeyFor(trackId));
		await store.deleteDownload(trackId);
		delete this.#statuses[trackId];
		delete this.progress[trackId];
		this.changes++;
	}

	/**
	 * Records the group, then attaches its cover. The record comes first so that a
	 * cover that hangs or fails costs the group its artwork and nothing else.
	 * Failures here fail no download; the tracks report their own.
	 */
	async #saveGroup(
		id: string,
		name: string,
		trackIds: string[],
		coverUrl: string | null,
	): Promise<void> {
		const { store } = this.#deps;
		try {
			const hasCover = (await store.getCover(id)) !== null;
			const group = { id, name, trackIds, coverKey: hasCover ? id : null };
			await store.putGroup(group);
			this.changes++;
			if (hasCover || !(await this.#storeCover(id, coverUrl))) return;

			await store.putGroup({ ...group, coverKey: id });
			this.changes++;
		} catch {
			// The group keeps whatever the last successful write gave it.
		}
	}

	/**
	 * Stores the cover under `key` unless one is already there, and resolves
	 * whether one is there afterwards. One already stored is kept: a retry should
	 * not depend on the server still answering for it. Concurrent calls for a key
	 * share one fetch, so an album's tracks and its group fetch its cover once.
	 * Never rejects: a cover failure fails no download.
	 */
	#storeCover(key: string, coverUrl: string | null): Promise<boolean> {
		const running = this.#covers.get(key);
		if (running) return running;

		const { store, fetch } = this.#deps;
		const run = (async () => {
			try {
				if ((await store.getCover(key)) !== null) return true;
				if (!coverUrl) return false;
				await this.#requestPersistence();
				const response = await fetch(mediaUrl(coverUrl));
				if (!response.ok) return false;
				await store.putCover({ key, blob: await response.blob() });
				return true;
			} catch {
				return false;
			} finally {
				this.#covers.delete(key);
			}
		})();
		this.#covers.set(key, run);
		return run;
	}

	/** A track's album cover, stored alongside its bytes so Singles keep artwork. */
	async #storeAlbumCover(track: TrackResponse): Promise<void> {
		const album = track.album;
		if (!album?.coverUrl) return;
		if (await this.#storeCover(albumCoverKey(album.id), album.coverUrl)) this.changes++;
	}

	/**
	 * Asked once, right before the first byte rather than at boot: browsers grant
	 * persistence on engagement, and a download is the engagement. Concurrent
	 * first downloads share the one request.
	 */
	#requestPersistence(): Promise<boolean> {
		return (this.#persistence ??= this.#deps.requestPersistence());
	}

	#pump(): void {
		while (this.#active < MAX_CONCURRENT) {
			const job = this.#pending.shift();
			if (!job) return;
			this.#active++;
			void this.#run(job).finally(() => {
				this.#active--;
				this.#pump();
			});
		}
	}

	/**
	 * Fetches a track's bytes, retrying with backoff when the server gave no
	 * response or answered 429 or 5xx. Any other answer is returned as it is.
	 * The retry runs inside the job, so a retrying track keeps its slot.
	 */
	async #fetchTrack(id: string): Promise<Response> {
		const { fetch, delay } = this.#deps;
		const url = mediaUrl(`/api/tracks/${id}/download?profile=${PROFILE}`);
		for (let attempt = 0; ; attempt++) {
			const retryAfter = RETRY_DELAYS_MS[attempt];
			let response: Response;
			try {
				response = await fetch(url);
			} catch (error) {
				if (retryAfter === undefined) throw error;
				await delay(retryAfter);
				continue;
			}
			if (!isRetryable(response.status) || retryAfter === undefined) return response;
			// Released, so a retry does not leave the failed answer's connection open.
			await response.body?.cancel().catch(() => {});
			await delay(retryAfter);
		}
	}

	async #run({ track, groupId }: Job): Promise<void> {
		const { store, blobs } = this.#deps;
		const id = track.id;
		this.#statuses[id] = 'downloading';
		this.progress[id] = 0;

		try {
			// Enqueued before #hydrate() had read the store: a track an earlier
			// session finished is not fetched again.
			const existing = await store.getDownload(id);
			if (existing?.status === 'done' && existing.blobKey && (await blobs.has(existing.blobKey))) {
				this.progress[id] = 1;
				this.#statuses[id] = 'done';
				return;
			}

			await this.#requestPersistence();

			const response = await this.#fetchTrack(id);
			if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
			const total = Number(response.headers.get('Content-Length')) || 0;
			const blobKey = blobKeyFor(id);
			let bytes = 0;
			await blobs.put(blobKey, response.body, (written) => {
				bytes = written;
				if (total > 0) this.progress[id] = Math.min(written / total, 1);
			});

			// Only now, with every byte stored, does the record say `done`. Written
			// earlier, an interrupted download would list as available and play a
			// truncated file.
			await store.putDownload({
				trackId: id,
				status: 'done',
				profile: PROFILE,
				bytes,
				blobKey,
				groupId,
				track,
			});
			this.progress[id] = 1;
			this.#statuses[id] = 'done';
			this.changes++;
			void this.#storeAlbumCover(track);
		} catch {
			// A failure leaves no record: the store is the offline library, and holds
			// only tracks whose bytes are there. The blob store's contract already
			// left nothing behind the failed put. Deleting also clears a `done` record
			// whose blob had gone missing, and error records from earlier builds.
			// The `error` status lives in memory only, enough to offer a retry.
			await store.deleteDownload(id).catch(() => {});
			delete this.progress[id];
			this.#statuses[id] = 'error';
			this.changes++;
		}
	}
}

function isRetryable(status: number): boolean {
	return status === 429 || status >= 500;
}

function blobKeyFor(trackId: string): string {
	return `track:${trackId}`;
}

let instance: Downloads | null = null;

export function getDownloads(): Downloads {
	if (!instance) {
		const { store, blobs } = getOfflineStorage();
		instance = new Downloads({
			store,
			blobs,
			// Bound: an unbound `fetch` called as a method throws "Illegal invocation".
			fetch: (...args) => fetch(...args),
			requestPersistence: requestPersistentStorage,
			delay: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
		});
	}
	return instance;
}
