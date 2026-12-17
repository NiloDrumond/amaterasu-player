import { error } from '@sveltejs/kit';
import { classifyPageFailure } from '$lib/services/auth-guard';
import type { PageLoad } from './$types';
import { getAlbum, getAlbumTracks } from '$lib/services/album-service';
import type { AlbumResponse } from '$lib/bindings/response/album/album-response';
import type { TrackResponse } from '$lib/bindings/response/track/track-response';

type LoadData = {
	album: AlbumResponse;
	tracks: TrackResponse[];
};
export const load: PageLoad = async ({ fetch, params }): Promise<LoadData> => {
	const [albumResult, tracksResult] = await Promise.all([
		getAlbum(fetch, params.id),
		getAlbumTracks(fetch, params.id),
	]);

	if (albumResult.status === 404) {
		error(404, 'Album not found');
	}

	if (!albumResult.data) {
		error(...classifyPageFailure(albumResult.status, albumResult.error ?? 'Failed to load album'));
	}
	if (!tracksResult.data) {
		error(
			...classifyPageFailure(tracksResult.status, tracksResult.error ?? 'Failed to load album'),
		);
	}

	return {
		album: albumResult.data,
		tracks: tracksResult.data,
	};
};
