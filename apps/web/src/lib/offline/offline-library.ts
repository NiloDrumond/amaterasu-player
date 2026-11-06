import type { OfflineStore } from './offline-store';
import type { DownloadGroupRecord, DownloadRecord } from './records';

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
	return ({ id, name, trackIds }: DownloadGroupRecord): GroupSummary => {
		const members = trackIds.flatMap((trackId) => stored.get(trackId) ?? []);
		return {
			id,
			name,
			trackIds,
			onDevice: members.length,
			total: trackIds.length,
			bytes: sumBytes(members),
		};
	};
}

function listedIds(groups: { trackIds: string[] }[]): Set<string> {
	return new Set(groups.flatMap((group) => group.trackIds));
}

function sumBytes(records: DownloadRecord[]): number {
	return records.reduce((total, record) => total + record.bytes, 0);
}

/** Reads the store and summarizes what it holds. Rejects if the store cannot be read. */
export async function readLibrary(
	store: Pick<OfflineStore, 'listGroups' | 'listDownloads'>,
): Promise<LibrarySummary> {
	const [groups, records] = await Promise.all([store.listGroups(), store.listDownloads()]);
	return summarizeLibrary(groups, records);
}

/**
 * Queued or running tracks no group lists. They have no record until their bytes
 * land, so only the queue knows them, and they are not Singles until then.
 */
export function activeOutsideGroups(groups: GroupSummary[], activeIds: string[]): string[] {
	const listed = listedIds(groups);
	return activeIds.filter((id) => !listed.has(id));
}
