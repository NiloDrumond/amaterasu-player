import { extractPaginationFromUrl } from '$lib/utils/pagination';
import type { PageLoad } from './$types';
import { getTracks } from '$lib/services/track-service';
import { error } from '@sveltejs/kit';
import { classifyPageFailure } from '$lib/services/auth-guard';

export const load: PageLoad = async ({ fetch, url }) => {
	const { limit, offset, page } = extractPaginationFromUrl(url);
	const { data: tracks, error: errorMessage, status } = await getTracks(fetch, { limit, offset });

	if (!tracks) {
		error(...classifyPageFailure(status, errorMessage ?? 'Failed to load tracks'));
	}

	return { tracks, page };
};
