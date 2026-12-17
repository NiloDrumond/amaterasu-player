import { error } from '@sveltejs/kit';
import { classifyPageFailure } from '$lib/services/auth-guard';
import { listCollections } from '$lib/services/album-collection-service';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch }) => {
	const { data, error: errorMessage, status } = await listCollections(fetch);
	if (!data) {
		error(...classifyPageFailure(status, errorMessage ?? 'Failed to load collections'));
	}
	return { collections: data };
};
