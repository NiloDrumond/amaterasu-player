import { extractPaginationFromUrl, extractSortFromUrl } from '$lib/utils/pagination';
import { error } from '@sveltejs/kit';
import { classifyPageFailure } from '$lib/services/auth-guard';
import type { PageLoad } from './$types';
import { getAlbums } from '$lib/services/album-service';
import type { GetAlbumsResponse } from '$lib/bindings/response/album/get-albums-response';

type LoadData = {
	albums: GetAlbumsResponse;
	page: number;
};

export const load: PageLoad = async ({ fetch, url }): Promise<LoadData> => {
	const { limit, offset, page } = extractPaginationFromUrl(url);
	const { sort, dir, seed } = extractSortFromUrl(url);
	const f = url.searchParams.get('f');
	const {
		data: albums,
		error: errorMessage,
		status,
	} = await getAlbums(fetch, {
		limit,
		offset,
		f,
		sort,
		dir,
		seed,
	});

	if (!albums) {
		error(...classifyPageFailure(status, errorMessage ?? 'Failed to load albums'));
	}

	return { albums, page };
};
