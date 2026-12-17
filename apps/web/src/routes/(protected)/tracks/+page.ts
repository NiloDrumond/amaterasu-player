import { extractPaginationFromUrl, extractSortFromUrl } from '$lib/utils/pagination';
import type { PageLoad } from './$types';
import { getTracks } from '$lib/services/track-service';
import { error } from '@sveltejs/kit';
import { classifyPageFailure } from '$lib/services/auth-guard';

export const load: PageLoad = async ({ fetch, url }) => {
	const { limit, offset, page } = extractPaginationFromUrl(url);
	const { sort, dir, seed } = extractSortFromUrl(url);
	const f = url.searchParams.get('f');
	const {
		data: tracks,
		error: errorMessage,
		status,
	} = await getTracks(fetch, {
		limit,
		offset,
		f,
		sort,
		dir,
		seed,
	});

	if (!tracks) {
		error(...classifyPageFailure(status, errorMessage ?? 'Failed to load tracks'));
	}

	return { tracks, page };
};
