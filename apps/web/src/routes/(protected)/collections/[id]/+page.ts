import { error } from '@sveltejs/kit';
import { classifyPageFailure } from '$lib/services/auth-guard';
import { extractPaginationFromUrl } from '$lib/utils/pagination';
import { getCollection, getCollectionAlbums } from '$lib/services/album-collection-service';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, params, url }) => {
	const { limit, offset, page } = extractPaginationFromUrl(url);
	const [collectionRes, albumsRes] = await Promise.all([
		getCollection(fetch, params.id),
		getCollectionAlbums(fetch, params.id, { limit, offset }),
	]);

	if (collectionRes.status === 404) {
		error(404, 'Collection not found');
	}
	if (!collectionRes.data) {
		error(
			...classifyPageFailure(
				collectionRes.status,
				collectionRes.error ?? 'Failed to load collection',
			),
		);
	}
	if (!albumsRes.data) {
		error(...classifyPageFailure(albumsRes.status, albumsRes.error ?? 'Failed to load collection'));
	}

	return {
		collection: collectionRes.data,
		albums: albumsRes.data,
		page,
	};
};
