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
	/** Null until the bytes land, and on failure. */
	blobKey: string | null;
	groupId: string | null;
	track: TrackResponse;
	error?: string;
};

/** A set of tracks downloaded together, keyed `album:{uuid}` or `playlist:{uuid}`. */
export type DownloadGroupRecord = {
	id: string;
	name: string;
	/** Member tracks in display order. */
	trackIds: string[];
	coverKey: string | null;
};

export type CoverRecord = { key: string; blob: Blob };
