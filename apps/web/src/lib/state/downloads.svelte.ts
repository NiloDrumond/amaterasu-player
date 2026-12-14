import type { TrackResponse } from '$lib/bindings/response/track/track-response';
import type { TranscodeProfile } from '$lib/bindings/response/transcode/transcode-profile';
import { mediaUrl } from '$lib/config';
import type { BlobStore } from '$lib/offline/blob-store';
import { getOfflineStorage } from '$lib/offline/offline-storage';
import { albumGroupId, parseGroupId, playlistGroupId } from '$lib/offline/group-id';
import { albumCover, albumCoverKey, type CoverSource } from '$lib/offline/resolve-cover-url';
import type { OfflineStore } from '$lib/offline/offline-store';
import type { DownloadGroupRecord, DownloadStatus } from '$lib/offline/records';
import { getAlbumTracks } from '$lib/services/album-service';
import type { Result } from '$lib/services/api';
import { downloadProfile } from '$lib/services/device-settings';
import { getPlaylistTracks } from '$lib/services/playlist-service';
import { asTrackResponse } from '$lib/utils/playlist-track';
import { requestPersistentStorage } from './storage-persistence';

export type DownloadDeps = {
	store: OfflineStore;
	blobs: BlobStore;
	fetch: typeof fetch;
	requestPersistence: () => Promise<boolean>;
	/** Waits `ms` milliseconds; injected so tests need not wait out the backoff. */
	delay: (ms: number) => Promise<void>;
	/** The device's download profile, read as each track starts. */
	downloadProfile: () => Promise<TranscodeProfile>;
};

const MAX_CONCURRENT = 2;
/** Waits before each retry; its length is the number of retries. */
const RETRY_DELAYS_MS = [2000, 4000, 8000];

/**
 * How asking the server for a group's tracks ended: `gone` when it no longer has
 * the album or playlist, which leaves the group as it was, and `failed` when it
 * could not be asked, which changes nothing.
 */
export type GroupFetchOutcome = 'resumed' | 'gone' | 'failed';

type Job = { track: TrackResponse; groupId: string | null; cancel: AbortController };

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
	/** Running jobs by track id, each with the promise that settles when it ends. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	#running = new Map<string, { job: Job; ended: Promise<void> }>();
	/**
	 * Group records being written by `#saveGroup()`, by group id; each settles,
	 * never rejects, once its write has landed or failed. Anything that reads a
	 * group to change it waits for these first, so a write still on its way cannot
	 * bring back a group just removed.
	 */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	#groupWrites = new Map<string, Promise<void>>();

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
		this.#pending.push({ track, groupId: groupId ?? null, cancel: new AbortController() });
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
		const cover = { key: albumCoverKey(albumId), remoteUrl: coverUrl };
		this.#enqueueGroup(albumGroupId(albumId), name, tracks, cover);
	}

	/**
	 * Downloads a playlist as a group, its tracks in playlist order, covered by
	 * its first track's album. Once the group exists, pressing again is
	 * `resumeGroup()`: the server's current tracks replace the snapshot's, so a
	 * track added is fetched and a track that left goes through the removal rule,
	 * and the group takes on the playlist's current `name`.
	 * There is no background sync.
	 */
	async downloadPlaylist(
		playlistId: string,
		name: string,
		tracks: TrackResponse[],
	): Promise<GroupFetchOutcome> {
		const groupId = playlistGroupId(playlistId);
		await this.#groupsWritten(groupId);
		if (await this.#deps.store.getGroup(groupId)) return this.resumeGroup(groupId, name);
		this.#enqueueGroup(groupId, name, tracks, albumCover(tracks[0]?.album));
		return 'resumed';
	}

	/**
	 * Enqueues every track as a member of `groupId` and records the group. Tracks
	 * already on the device are not fetched again, but stay members.
	 */
	#enqueueGroup(
		groupId: string,
		name: string,
		tracks: TrackResponse[],
		cover: CoverSource | null,
	): void {
		const trackIds = tracks.map((track) => track.id);
		for (const track of tracks) this.enqueueTrack(track, groupId);
		void this.#saveGroup(groupId, name, trackIds, cover);
	}

	/** Removes a track, record and bytes, then its album's cover unless something else uses it. */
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
		const album = record?.track.album;
		if (album) await this.#deleteCoverIfUnused(albumCoverKey(album.id));
	}

	/**
	 * Removes a Download Group. Each member goes unless another group lists it or
	 * it was downloaded on its own (a null `groupId`), as `remove()` removes it,
	 * album cover included. Then the group record goes, then its cover unless
	 * something else still uses it. The group's own queued and
	 * running downloads stop first, and write no record.
	 *
	 * The group record goes after its members, so a removal that fails part-way
	 * leaves the group listed and can be run again.
	 */
	async removeGroup(groupId: string): Promise<void> {
		const { store } = this.#deps;
		await this.#groupsWritten(groupId);
		const groups = await store.listGroups();
		const others = listedElsewhere(groups, groupId);
		await this.#cancel((job) => job.groupId === groupId && !others.has(job.track.id));

		const group = groups.find((g) => g.id === groupId);
		if (!group) return;
		await this.#removeMembers(group.trackIds, others);
		await store.deleteGroup(groupId);
		this.changes++;
		if (group.coverKey) await this.#deleteCoverIfUnused(group.coverKey);
	}

	/**
	 * Resumes a Download Group, album or playlist: asks the server for its current
	 * tracks, saves them as the group's `trackIds`, and enqueues those not on the
	 * device. A track that left the group goes as `removeGroup()` would remove it.
	 * A `name` the caller has from the server, as the playlist page does, becomes
	 * the group's: an old title stays until the group is downloaded again. The
	 * track endpoints carry no name, so a resume from the group's page keeps it.
	 *
	 * Needs the server, since a track never fetched has no snapshot to fetch it
	 * from. A 404 resolves `gone` and marks the group `gone`, which a later
	 * success clears; it changes nothing else. Any other failure resolves
	 * `failed` and changes nothing.
	 */
	async resumeGroup(groupId: string, name?: string): Promise<GroupFetchOutcome> {
		const { store } = this.#deps;
		const current = await fetchGroupTracks(this.#deps.fetch, groupId);
		if (current.status === 404) {
			await this.#markGone(groupId);
			return 'gone';
		}
		if (!current.data) return 'failed';
		await this.#groupsWritten(groupId);

		const groups = await store.listGroups();
		const group = groups.find((g) => g.id === groupId);
		// Removed while the server was asked: a resume must not bring it back.
		if (!group) return 'failed';
		const trackIds = current.data.map((track) => track.id);
		const left = group.trackIds.filter((id) => !trackIds.includes(id));
		// Written field by field, so a `gone` an earlier resume set is dropped.
		await store.putGroup({
			id: group.id,
			name: name ?? group.name,
			trackIds,
			coverKey: group.coverKey,
		});
		this.changes++;

		const others = listedElsewhere(groups, groupId);
		const gone = left.filter((id) => !others.has(id));
		await this.#cancel((job) => job.groupId === groupId && gone.includes(job.track.id));
		await this.#removeMembers(left, others);
		for (const track of current.data) this.enqueueTrack(track, groupId);
		return 'resumed';
	}

	/** Records that the server no longer has the group's album or playlist. */
	async #markGone(groupId: string): Promise<void> {
		const { store } = this.#deps;
		await this.#groupsWritten(groupId);
		const group = await store.getGroup(groupId);
		// Removed while the server was asked: marking it must not bring it back.
		if (!group || group.gone) return;
		await store.putGroup({ ...group, gone: true });
		this.changes++;
	}

	/**
	 * Removes each of `trackIds` that `others` does not list and that was not
	 * downloaded on its own: the removal rule a group's members go through.
	 */
	async #removeMembers(trackIds: string[], others: Set<string>): Promise<void> {
		const { store } = this.#deps;
		for (const trackId of trackIds) {
			if (others.has(trackId)) continue;
			const record = await store.getDownload(trackId);
			if (record && record.groupId === null) continue;
			await this.remove(trackId);
		}
	}

	/**
	 * Removes every download: stops the queue, then deletes all stored bytes, then
	 * every record, group and cover. The outbox is not touched.
	 *
	 * Bytes go by walking the blob store, not the records, so stubs of killed
	 * downloads go too. They go before the records, as in `remove()`, so a clear
	 * that fails part-way can be run again.
	 */
	async clearAll(): Promise<void> {
		const { store, blobs } = this.#deps;
		await this.#cancel(() => true);
		await this.#groupsWritten();
		await blobs.clear();
		await store.clearLibrary();
		this.#statuses = {};
		this.progress = {};
		this.changes++;
	}

	/**
	 * Deletes a cover once no group and no record refers to it. A record refers to
	 * its album's cover, which a Single stores alongside its bytes.
	 */
	async #deleteCoverIfUnused(key: string): Promise<void> {
		const { store } = this.#deps;
		const [groups, records] = await Promise.all([store.listGroups(), store.listDownloads()]);
		const inUse =
			groups.some((g) => g.coverKey === key) ||
			records.some((r) => r.track.album && albumCoverKey(r.track.album.id) === key);
		if (!inUse) await store.deleteCover(key);
	}

	/**
	 * Stops the jobs `which` picks, queued or running, and resolves once the
	 * running ones have cleaned up. A cancelled track ends with no status, as if
	 * it had never been asked for.
	 */
	async #cancel(which: (job: Job) => boolean): Promise<void> {
		const dropped = this.#pending.filter(which);
		this.#pending = this.#pending.filter((job) => !which(job));
		for (const { track } of dropped) {
			delete this.#statuses[track.id];
			delete this.progress[track.id];
		}
		const running = [...this.#running.values()].filter(({ job }) => which(job));
		for (const { job } of running) job.cancel.abort();
		await Promise.all(running.map(({ ended }) => ended));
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
		cover: CoverSource | null,
	): Promise<void> {
		const { store } = this.#deps;
		const written = (async () => {
			const hasCover = cover !== null && (await store.getCover(cover.key)) !== null;
			await store.putGroup({ id, name, trackIds, coverKey: hasCover ? cover.key : null });
			return hasCover;
		})();
		const settled = written.then(
			() => {},
			() => {},
		);
		this.#groupWrites.set(id, settled);
		try {
			let hasCover: boolean;
			try {
				hasCover = await written;
			} finally {
				if (this.#groupWrites.get(id) === settled) this.#groupWrites.delete(id);
			}
			this.changes++;
			if (hasCover || cover === null || !(await this.#storeCover(cover.key, cover.remoteUrl))) {
				return;
			}

			// Read again, so a resume that ran meanwhile keeps its tracks and name.
			const current = await store.getGroup(id);
			// Removed while its cover was on the way: the cover must not bring it back.
			if (current === null) return await this.#deleteCoverIfUnused(cover.key);
			await store.putGroup({ ...current, coverKey: cover.key });
			this.changes++;
		} catch {
			// The group keeps whatever the last successful write gave it.
		}
	}

	/** Settles once the group records `#saveGroup()` is writing for `groupId`, or for every group, have landed. */
	async #groupsWritten(groupId?: string): Promise<void> {
		if (groupId === undefined) await Promise.all(this.#groupWrites.values());
		else await this.#groupWrites.get(groupId);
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

	/**
	 * A track's album cover, stored alongside its bytes so Singles keep artwork.
	 * Never rejects: a cover failure fails no download.
	 */
	async #storeAlbumCover(track: TrackResponse): Promise<void> {
		const album = track.album;
		if (!album?.coverUrl) return;
		const key = albumCoverKey(album.id);
		if (!(await this.#storeCover(key, album.coverUrl))) return;
		try {
			// Removed, or cleared, while its cover was on the way: the cover must not
			// outlive everything that refers to it.
			if ((await this.#deps.store.getDownload(track.id)) === null) {
				return await this.#deleteCoverIfUnused(key);
			}
			this.changes++;
		} catch {
			// The cover stays; a later removal of its album takes it.
		}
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
			const ended = this.#run(job).finally(() => {
				this.#running.delete(job.track.id);
				this.#active--;
				this.#pump();
			});
			this.#running.set(job.track.id, { job, ended });
		}
	}

	/**
	 * Fetches a track's bytes into the blob store and resolves how many landed,
	 * retrying with backoff when the server gave no response, answered 429 or
	 * 5xx, or dropped the connection part-way through the body. Any other answer,
	 * and a failed write to storage, fails at once. The retry runs inside the job,
	 * so a retrying track keeps its slot.
	 */
	async #fetchTrack(
		id: string,
		profile: TranscodeProfile,
		blobKey: string,
		signal: AbortSignal,
	): Promise<number> {
		for (let attempt = 0; ; attempt++) {
			try {
				return await this.#tryFetchTrack(id, profile, blobKey, signal);
			} catch (error) {
				const retryAfter = RETRY_DELAYS_MS[attempt];
				if (!(error instanceof Retryable) || signal.aborted || retryAfter === undefined) {
					throw error;
				}
				this.progress[id] = 0;
				await untilAborted(this.#deps.delay(retryAfter), signal);
			}
		}
	}

	/** One try at `#fetchTrack()`. Rejects with a `Retryable` when another try might succeed. */
	async #tryFetchTrack(
		id: string,
		profile: TranscodeProfile,
		blobKey: string,
		signal: AbortSignal,
	): Promise<number> {
		const { fetch, blobs } = this.#deps;
		const url = mediaUrl(`/api/tracks/${id}/download?profile=${profile}`);
		let response: Response;
		try {
			response = await untilAborted(fetch(url, { signal }), signal);
		} catch (error) {
			throw signal.aborted ? error : new Retryable(error);
		}
		if (isRetryable(response.status)) {
			// Released, so a retry does not leave the failed answer's connection open.
			await response.body?.cancel().catch(() => {});
			throw new Retryable(new Error(`HTTP ${response.status}`));
		}
		if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);

		const total = Number(response.headers.get('Content-Length')) || 0;
		let bytes = 0;
		const body = watchReads(response.body);
		try {
			// Piped so a cancel errors the stream the blob store reads, whatever the
			// fetch does with its signal; a failed put leaves nothing stored.
			await blobs.put(
				blobKey,
				body.stream.pipeThrough(new TransformStream(), { signal }),
				(written) => {
					bytes = written;
					if (total > 0) this.progress[id] = Math.min(written / total, 1);
				},
			);
		} catch (error) {
			// Only a dropped connection is worth another try; a write that failed,
			// as on a full disk, would fail again.
			if (!body.failed() || signal.aborted) throw error;
			// The contract says a failed put stored nothing; a retry must not count on it.
			await blobs.delete(blobKey).catch(() => {});
			throw new Retryable(error);
		}
		return bytes;
	}

	async #run({ track, groupId, cancel }: Job): Promise<void> {
		const { store, blobs } = this.#deps;
		const id = track.id;
		const signal = cancel.signal;
		const blobKey = blobKeyFor(id);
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

			// Read as the track starts, so a change applies to every track not yet
			// begun, and the record keeps the profile its bytes were fetched with.
			const profile = await this.#deps.downloadProfile();
			const bytes = await this.#fetchTrack(id, profile, blobKey, signal);

			// Only now, with every byte stored, does the record say `done`. Written
			// earlier, an interrupted download would list as available and play a
			// truncated file.
			signal.throwIfAborted();
			await store.putDownload({
				trackId: id,
				status: 'done',
				profile,
				bytes,
				blobKey,
				groupId,
				track,
			});
			// Cancelled while the record was written: the catch takes it back out.
			signal.throwIfAborted();
			this.progress[id] = 1;
			this.#statuses[id] = 'done';
			this.changes++;
			void this.#storeAlbumCover(track);
		} catch {
			if (signal.aborted) {
				// Cancelled: no record, no bytes, and no status, as if never asked for.
				// Bytes first, as in `remove()`.
				await blobs.delete(blobKey).catch(() => {});
				await store.deleteDownload(id).catch(() => {});
				delete this.progress[id];
				delete this.#statuses[id];
				this.changes++;
				return;
			}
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

/** `promise`, or a rejection as soon as `signal` aborts, whichever comes first. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
	if (signal.aborted) return Promise.reject(signal.reason);
	return new Promise<T>((resolve, reject) => {
		const onAbort = () => reject(signal.reason);
		signal.addEventListener('abort', onAbort, { once: true });
		promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
	});
}

/** A failure another try might get past, carrying the error that caused it. */
class Retryable extends Error {
	constructor(cause: unknown) {
		super('Retryable download failure', { cause });
	}
}

/**
 * `body` as a stream that remembers whether reading it failed, which tells a
 * dropped connection apart from a failed write when the blob store rejects.
 */
function watchReads(body: ReadableStream<Uint8Array>) {
	const reader = body.getReader();
	let failed = false;
	const stream = new ReadableStream<Uint8Array>({
		async pull(controller) {
			let chunk: ReadableStreamReadResult<Uint8Array>;
			try {
				chunk = await reader.read();
			} catch (error) {
				failed = true;
				throw error;
			}
			if (chunk.done) controller.close();
			else controller.enqueue(chunk.value);
		},
		cancel: (reason) => reader.cancel(reason),
	});
	return { stream, failed: () => failed };
}

function isRetryable(status: number): boolean {
	return status === 429 || status >= 500;
}

/**
 * A group's current tracks, by the kind its id names: `album:{uuid}` or
 * `playlist:{uuid}`. A playlist's come as plain tracks, since they are stored
 * as snapshots and its membership fields mean nothing outside the playlist.
 */
async function fetchGroupTracks(
	fetch: typeof globalThis.fetch,
	groupId: string,
): Promise<Result<TrackResponse[]>> {
	const source = parseGroupId(groupId);
	if (source?.kind === 'album') return getAlbumTracks(fetch, source.albumId);
	if (source?.kind === 'playlist') {
		const result = await getPlaylistTracks(fetch, source.playlistId);
		if (result.data === null) return result;
		return { ...result, data: result.data.map(asTrackResponse) };
	}
	return { data: null, error: `Not a group: ${groupId}`, status: null };
}

/** Every track a group other than `groupId` lists. */
function listedElsewhere(groups: DownloadGroupRecord[], groupId: string): Set<string> {
	return new Set(groups.filter((g) => g.id !== groupId).flatMap((g) => g.trackIds));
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
			downloadProfile,
		});
	}
	return instance;
}
