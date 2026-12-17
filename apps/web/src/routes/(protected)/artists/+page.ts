import { extractPaginationFromUrl, extractSortFromUrl } from '$lib/utils/pagination';
import type { PageLoad } from './$types';
import { getArtists } from '$lib/services/artist-service';
import type { GetArtistsResponse } from '$lib/bindings/response/artist/get-artists-response';
import { error } from '@sveltejs/kit';
import { classifyPageFailure } from '$lib/services/auth-guard';

type LoadData = {
	artists: GetArtistsResponse;
	page: number;
};

export const load: PageLoad = async ({ fetch, url }): Promise<LoadData> => {
	const { limit, offset, page } = extractPaginationFromUrl(url);
	const { sort, dir, seed } = extractSortFromUrl(url);
	const q = url.searchParams.get('q');
	const {
		data: artists,
		error: errorMessage,
		status,
	} = await getArtists(fetch, {
		limit,
		offset,
		q,
		sort,
		dir,
		seed,
	});

	if (!artists) {
		error(...classifyPageFailure(status, errorMessage ?? 'Failed to load artists'));
	}

	return { artists, page };
};
