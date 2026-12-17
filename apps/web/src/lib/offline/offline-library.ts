import type { TrackResponse } from '$lib/bindings/response/track/track-response';
import type { PlaybackContext } from '$lib/player/player.svelte';
import type { BlobStore } from './blob-store';
import { parseGroupId } from './group-id';
import type { OfflineStore } from './offline-store';
import type { DownloadGroupRecord, DownloadRecord } from './records';
import { albumCover, type CoverSource } from './resolve-cover-url';

/** A Download Group as the Downloads page shows it. */
export type GroupSummary = {
	id: string;
	name: string;
	trackIds: string[];
	/** Listed tracks on the device. */
	onDevice: number;
	/** Tracks the group lists, on the device or not. */
	total: number;
	/** Recorded size of the tracks on the device. */
	bytes: number;
	cover: CoverSource | null;
};

export type SinglesSummary = { trackIds: string[]; bytes: number };

export type LibrarySummary = { groups: GroupSummary[]; singles: SinglesSummary };

/**
 * What the Offline Library holds, worked out from the store's records alone.
 *
 * A group's `trackIds` are the authority on membership, so a track listed by a
 * group is never a Single, even when its record has a null `groupId` because it
 * was on the device before the group asked for it.
 */
export function summarizeLibrary(
	groups: DownloadGroupRecord[],
	records: DownloadRecord[],
): LibrarySummary {
	const stored = new Map(
		records.filter((record) => record.status === 'done').map((r) => [r.trackId, r]),
	);
	const listed = listedIds(groups);
	const singles = [...stored.values()].filter(
		(record) => record.groupId === null && !listed.has(record.trackId),
	);

	return {
		groups: groups.map(summarizeGroup(stored)).sort((a, b) => a.name.localeCompare(b.name)),
		singles: { trackIds: singles.map((r) => r.trackId), bytes: sumBytes(singles) },
	};
}

function summarizeGroup(stored: Map<string, DownloadRecord>) {
	return ({ id, name, trackIds, coverKey }: DownloadGroupRecord): GroupSummary => {
		const members = trackIds.flatMap((trackId) => stored.get(trackId) ?? []);
		return {
			cover: groupCover(coverKey, members),
			id,
			name,
			trackIds,
			onDevice: members.length,
			total: trackIds.length,
			bytes: sumBytes(members),
		};
	};
}

/**
 * The group's stored cover, or else its first track's album, which is how a
 * playlist gets one. Only tracks on the device have a snapshot to read the
 * album from, so the first of those stands in.
 */
function groupCover(coverKey: string | null, members: DownloadRecord[]): CoverSource | null {
	const first = albumCover(members.find((record) => record.track.album)?.track.album);
	if (!coverKey) return first;
	return { key: coverKey, remoteUrl: first?.key === coverKey ? first.remoteUrl : null };
}

function listedIds(groups: { trackIds: string[] }[]): Set<string> {
	return new Set(groups.flatMap((group) => group.trackIds));
}

function sumBytes(records: DownloadRecord[]): number {
	return records.reduce((total, record) => total + record.bytes, 0);
}

/** The library, with `total`: the bytes the device holds for it. */
export type LibraryWithUsage = LibrarySummary & { total: number };

/**
 * Reads the stores and summarizes what they hold. Rejects if either cannot be read.
 *
 * The total is what the blob store holds, not a sum of records: bytes a killed
 * download left with no record take space too, and must not hide.
 */
export async function readLibrary(
	store: Pick<OfflineStore, 'listGroups' | 'listDownloads'>,
	blobs: Pick<BlobStore, 'usage'>,
): Promise<LibraryWithUsage> {
	const [groups, records, total] = await Promise.all([
		store.listGroups(),
		store.listDownloads(),
		blobs.usage(),
	]);
	return { ...summarizeLibrary(groups, records), total };
}

/**
 * Queued or running tracks no group lists. They have no record until their bytes
 * land, so only the queue knows them, and they are not Singles until then.
 */
export function activeOutsideGroups(groups: GroupSummary[], activeIds: string[]): string[] {
	const listed = listedIds(groups);
	return activeIds.filter((id) => !listed.has(id));
}

/**
 * The id the Singles go by on `/downloads/[groupId]`. Group ids always carry an
 * `album:` or `playlist:` prefix, so an id with no prefix is never a group's.
 */
export const SINGLES_ID = 'singles';

/** One group, or the Singles, as its page shows it. */
export type OfflineGroup = {
	name: string;
	tracks: TrackResponse[];
	/**
	 * Tracks the group lists, on the device or not. More than `tracks` means the
	 * group is partial. The Singles list only what is on the device.
	 */
	total: number;
	/** Where a play from this page comes from, so scrobbles match online listening. */
	origin: PlaybackContext;
	/** The server no longer has the album or playlist, so the group cannot resume. */
	gone: boolean;
};

/**
 * The tracks of one group that are on the device, in the group's order, from
 * their snapshots alone. A track never fetched has no snapshot, so it is not
 * listed. Resolves `null` for an id the store does not know.
 */
export async function readGroup(
	store: Pick<OfflineStore, 'getGroup' | 'listGroups' | 'listDownloads'>,
	id: string,
): Promise<OfflineGroup | null> {
	if (id === SINGLES_ID) {
		const [groups, records] = await Promise.all([store.listGroups(), store.listDownloads()]);
		const stored = storedTracks(records);
		const { singles } = summarizeLibrary(groups, records);
		const tracks = pick(stored, singles.trackIds);
		return { name: 'Singles', tracks, total: tracks.length, origin: {}, gone: false };
	}
	const [group, records] = await Promise.all([store.getGroup(id), store.listDownloads()]);
	if (!group) return null;
	return {
		name: group.name,
		tracks: pick(storedTracks(records), group.trackIds),
		total: group.trackIds.length,
		origin: originOf(group.id),
		gone: group.gone ?? false,
	};
}

function originOf(groupId: string): PlaybackContext {
	const source = parseGroupId(groupId);
	if (source?.kind === 'album') return { albumId: source.albumId };
	if (source?.kind === 'playlist') return { playlistId: source.playlistId };
	return {};
}

function storedTracks(records: DownloadRecord[]): Map<string, TrackResponse> {
	return new Map(records.filter((r) => r.status === 'done').map((r) => [r.trackId, r.track]));
}

function pick(stored: Map<string, TrackResponse>, trackIds: string[]): TrackResponse[] {
	return trackIds.flatMap((trackId) => stored.get(trackId) ?? []);
}
