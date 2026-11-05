import type { PageLoad } from './$types';
import { error } from '@sveltejs/kit';
import { classifyPageFailure } from '$lib/services/auth-guard';
import { getAdminAlbum, getAdminArtist } from '$lib/services/admin-service';
import { getAlbumTracks } from '$lib/services/album-service';

export const load: PageLoad = async ({ fetch, params }) => {
	const { data: album, error: err, status } = await getAdminAlbum(fetch, params.id);
	if (status === 404) error(404, 'Album not found');
	if (!album) error(...classifyPageFailure(status, err));

	const [artist, tracksRes] = await Promise.all([
		album.artistId
			? getAdminArtist(fetch, album.artistId).then((r) => r.data)
			: Promise.resolve(null),
		getAlbumTracks(fetch, album.id),
	]);

	return { album, artist, tracks: tracksRes.data ?? [] };
};
