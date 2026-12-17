import type { PageLoad } from './$types';
import { error } from '@sveltejs/kit';
import { classifyPageFailure } from '$lib/services/auth-guard';
import { getAdminTrack, getAdminAlbum, getAdminArtist } from '$lib/services/admin-service';

export const load: PageLoad = async ({ fetch, params }) => {
	const { data: track, error: trackErr, status } = await getAdminTrack(fetch, params.id);
	if (status === 404) error(404, 'Track not found');
	if (!track) error(...classifyPageFailure(status, trackErr));

	const [album, artist] = await Promise.all([
		track.albumId ? getAdminAlbum(fetch, track.albumId).then((r) => r.data) : Promise.resolve(null),
		track.artistId
			? getAdminArtist(fetch, track.artistId).then((r) => r.data)
			: Promise.resolve(null),
	]);

	return { track, album, artist };
};
