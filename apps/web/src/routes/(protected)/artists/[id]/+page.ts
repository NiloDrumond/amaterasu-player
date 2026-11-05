import { error } from '@sveltejs/kit';
import { classifyPageFailure } from '$lib/services/auth-guard';
import type { PageLoad } from './$types';
import { getArtist, getArtistAlbums, getArtistTracks } from '$lib/services/artist-service';
import type { AlbumResponse } from '$lib/bindings/response/album/album-response';
import type { ArtistResponse } from '$lib/bindings/response/artist/artist-response';
import type { TrackResponse } from '$lib/bindings/response/track/track-response';

type LoadData = {
	artist: ArtistResponse;
	albums: AlbumResponse[];
	tracks: TrackResponse[];
};
export const load: PageLoad = async ({ fetch, params }): Promise<LoadData> => {
	const [artistResult, albumsResult, tracksResult] = await Promise.all([
		getArtist(fetch, params.id),
		getArtistAlbums(fetch, params.id),
		getArtistTracks(fetch, params.id),
	]);

	if (artistResult.status === 404) {
		error(404, 'Artist not found');
	}

	if (!artistResult.data) {
		error(
			...classifyPageFailure(artistResult.status, artistResult.error ?? 'Failed to load artist'),
		);
	}
	if (!albumsResult.data) {
		error(
			...classifyPageFailure(albumsResult.status, albumsResult.error ?? 'Failed to load artist'),
		);
	}
	if (!tracksResult.data) {
		error(
			...classifyPageFailure(tracksResult.status, tracksResult.error ?? 'Failed to load artist'),
		);
	}

	return {
		artist: artistResult.data,
		albums: albumsResult.data,
		tracks: tracksResult.data,
	};
};
