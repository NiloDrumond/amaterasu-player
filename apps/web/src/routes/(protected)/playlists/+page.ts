import { extractPaginationFromUrl, extractSortFromUrl } from '$lib/utils/pagination';
import type { PageLoad } from './$types';
import { getPlaylists } from '$lib/services/playlist-service';
import { error } from '@sveltejs/kit';
import { classifyPageFailure } from '$lib/services/auth-guard';

export const load: PageLoad = async ({ fetch, url }) => {
	const { limit, offset, page } = extractPaginationFromUrl(url);
	const { sort, dir, seed } = extractSortFromUrl(url);
	const q = url.searchParams.get('q');
	const {
		data: playlists,
		error: errorMessage,
		status,
	} = await getPlaylists(fetch, {
		limit,
		offset,
		q,
		sort,
		dir,
		seed,
	});

	if (!playlists) {
		error(...classifyPageFailure(status, errorMessage ?? 'Failed to load playlists'));
	}

	return { playlists, page };
};
