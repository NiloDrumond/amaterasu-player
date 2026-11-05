import { extractPaginationFromUrl } from '$lib/utils/pagination';
import { error } from '@sveltejs/kit';
import { classifyPageFailure } from '$lib/services/auth-guard';
import type { PageLoad } from './$types';
import { getAlbums } from '$lib/services/album-service';

export const load: PageLoad = async ({ fetch, url }) => {
	const { limit, offset, page } = extractPaginationFromUrl(url);
	const { data: albums, error: errorMessage, status } = await getAlbums(fetch, { limit, offset });

	if (!albums) {
		error(...classifyPageFailure(status, errorMessage ?? 'Failed to load albums'));
	}

	return { albums, page };
};
