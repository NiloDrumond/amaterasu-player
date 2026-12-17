import type { TrackAlbumResponse } from '$lib/bindings/response/track/track-album-response';
import { mediaUrl } from '$lib/config';
import type { OfflineStore } from './offline-store';
import type { ResolvedUrl } from './resolve-stream-url';

/** Where an album's cover is stored: per album, shared by its group and its Singles. */
export function albumCoverKey(albumId: string): string {
	return `album:${albumId}`;
}

/** A cover to show: the key it would be stored under, and the server's URL for it. */
export type CoverSource = { key: string; remoteUrl: string | null };

export function albumCover(album: TrackAlbumResponse | null | undefined): CoverSource | null {
	return album ? { key: albumCoverKey(album.id), remoteUrl: album.coverUrl } : null;
}

/**
 * The URL to show a cover from: the stored cover when it is on the device, the
 * server's otherwise, and `null` when there is neither. A local URL is an
 * object URL the caller owns and must revoke.
 *
 * Never rejects. A store that cannot be read resolves remote, as
 * `resolveStreamUrl` does.
 */
export async function resolveCoverUrl(
	source: CoverSource,
	store: Pick<OfflineStore, 'getCover'>,
): Promise<ResolvedUrl | null> {
	try {
		const blob = await store.getCover(source.key);
		if (blob) return { url: URL.createObjectURL(blob), isLocal: true };
	} catch {
		// Fall through to the server's cover.
	}
	return source.remoteUrl ? { url: mediaUrl(source.remoteUrl), isLocal: false } : null;
}
