import type { PageLoad } from './$types';
import { error } from '@sveltejs/kit';
import { classifyPageFailure } from '$lib/services/auth-guard';
import { searchAll, type SearchEntityType, type SearchHit } from '$lib/services/search-service';

const PAGE_SIZE = 25;

export const load: PageLoad = async ({ fetch, url }) => {
	const q = url.searchParams.get('q') ?? '';
	const noHits: SearchHit[] = [];
	if (!q) return { hits: noHits, pageSize: PAGE_SIZE };

	const type = (url.searchParams.get('type') as SearchEntityType | null) ?? 'track';
	const page = Number.parseInt(url.searchParams.get('page') ?? '1', 10);
	const {
		data,
		error: message,
		status,
	} = await searchAll(fetch, {
		q,
		type,
		page,
		pageSize: PAGE_SIZE,
	});
	if (!data) error(...classifyPageFailure(status, message));
	return { hits: data, pageSize: PAGE_SIZE };
};
