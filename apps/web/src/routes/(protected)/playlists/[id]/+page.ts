import { error } from '@sveltejs/kit';
import { classifyPageFailure } from '$lib/services/auth-guard';
import type { PageLoad } from './$types';
import { getPlaylist, getPlaylistTracks } from '$lib/services/playlist-service';
import type { PlaylistResponse } from '$lib/bindings/response/playlist/playlist-response';
import type { PlaylistTrackResponse } from '$lib/bindings/response/playlist/playlist-track-response';

type LoadData = {
	playlist: PlaylistResponse;
	tracks: PlaylistTrackResponse[];
};
export const load: PageLoad = async ({ fetch, params }): Promise<LoadData> => {
	const [playlistResult, tracksResult] = await Promise.all([
		getPlaylist(fetch, params.id),
		getPlaylistTracks(fetch, params.id),
	]);

	if (playlistResult.status === 404) {
		error(404, 'Playlist not found');
	}

	if (!playlistResult.data) {
		error(
			...classifyPageFailure(
				playlistResult.status,
				playlistResult.error ?? 'Failed to load playlist',
			),
		);
	}
	if (!tracksResult.data) {
		error(
			...classifyPageFailure(tracksResult.status, tracksResult.error ?? 'Failed to load playlist'),
		);
	}

	return {
		playlist: playlistResult.data,
		tracks: tracksResult.data,
	};
};
