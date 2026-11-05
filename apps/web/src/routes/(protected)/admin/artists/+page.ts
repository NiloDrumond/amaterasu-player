import { extractPaginationFromUrl } from '$lib/utils/pagination';
import type { PageLoad } from './$types';
import { getArtists } from '$lib/services/artist-service';
import { error } from '@sveltejs/kit';
import { classifyPageFailure } from '$lib/services/auth-guard';

export const load: PageLoad = async ({ fetch, url }) => {
	const { limit, offset, page } = extractPaginationFromUrl(url);
	const { data: artists, error: errorMessage, status } = await getArtists(fetch, { limit, offset });

	if (!artists) {
		error(...classifyPageFailure(status, errorMessage ?? 'Failed to load artists'));
	}

	return { artists, page };
};
