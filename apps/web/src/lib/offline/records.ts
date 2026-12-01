import type { TrackResponse } from '$lib/bindings/response/track/track-response';
import type { TranscodeProfile } from '$lib/bindings/response/transcode/transcode-profile';

export type DownloadStatus = 'queued' | 'downloading' | 'done' | 'error';

/**
 * One downloaded (or downloading) track.
 *
 * The record carries a full `TrackResponse` rather than an id to join against:
 * offline there is no library to join with, so this snapshot *is* the offline
 * library. It is deliberately denormalized and goes stale the same way any
 * downloaded copy does.
 */
export type DownloadRecord = {
	trackId: string;
	status: DownloadStatus;
	profile: TranscodeProfile;
	bytes: number;
	/** Null until the bytes land. */
	blobKey: string | null;
	groupId: string | null;
	track: TrackResponse;
};

/** A set of tracks downloaded together, keyed `album:{uuid}` or `playlist:{uuid}`. */
export type DownloadGroupRecord = {
	id: string;
	name: string;
	/**
	 * Member tracks in display order, and the authority on membership. A
	 * download's `groupId` only names the group that fetched it, so it stays null
	 * for a track that was already on the device when its album was enqueued.
	 */
	trackIds: string[];
	coverKey: string | null;
	/**
	 * Set once a resume found the album or playlist gone from the server (a 404),
	 * so the group offers removal only; cleared by a later resume that succeeds.
	 * Optional, since records written before it existed lack it.
	 */
	gone?: boolean;
};

export type CoverRecord = { key: string; blob: Blob };
