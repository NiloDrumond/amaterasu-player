import type { TrackResponse } from '$lib/bindings/response/track/track-response';
import { mediaUrl } from '$lib/config';
import type { BlobStore } from './blob-store';
import type { OfflineStore } from './offline-store';

export type ResolvedUrl = { url: string; isLocal: boolean };

export function remoteStreamUrl(trackId: string): string {
	return mediaUrl(`/api/tracks/${trackId}/stream`);
}

/**
 * The URL to play `track` from: the downloaded bytes when they are on the
 * device, the server's stream otherwise. A local URL is an object URL the
 * caller owns and must revoke (in the app, a file URL, where revoking is a no-op).
 *
 * Never rejects. A store that cannot be read (node, a broken IndexedDB) and a
 * record that outlived its bytes (evicted storage, a half-run delete) both
 * resolve remote: a player that cannot read the offline store streams.
 */
export async function resolveStreamUrl(
	track: TrackResponse,
	store: Pick<OfflineStore, 'getDownload'>,
	blobs: Pick<BlobStore, 'getUrl'>,
): Promise<ResolvedUrl> {
	try {
		const record = await store.getDownload(track.id);
		if (record?.status === 'done' && record.blobKey) {
			return { url: await blobs.getUrl(record.blobKey), isLocal: true };
		}
	} catch {
		// Fall through to the stream.
	}
	return { url: remoteStreamUrl(track.id), isLocal: false };
}
