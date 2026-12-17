import type { PageLoad } from './$types';
import { error } from '@sveltejs/kit';
import { classifyPageFailure } from '$lib/services/auth-guard';
import { getAdminArtist } from '$lib/services/admin-service';
import { getArtistAlbums, getArtistTracks } from '$lib/services/artist-service';

export const load: PageLoad = async ({ fetch, params }) => {
	const { data: artist, error: err, status } = await getAdminArtist(fetch, params.id);
	if (status === 404) error(404, 'Artist not found');
	if (!artist) error(...classifyPageFailure(status, err));

	const [albums, tracks] = await Promise.all([
		getArtistAlbums(fetch, artist.id),
		getArtistTracks(fetch, artist.id),
	]);
	if (!albums.data) error(...classifyPageFailure(albums.status, albums.error));
	if (!tracks.data) error(...classifyPageFailure(tracks.status, tracks.error));

	return { artist, albums: albums.data, tracks: tracks.data };
};
