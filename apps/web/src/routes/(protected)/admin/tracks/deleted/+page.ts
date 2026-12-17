import type { PageLoad } from './$types';
import { error } from '@sveltejs/kit';
import { classifyPageFailure } from '$lib/services/auth-guard';
import { listDeletedTracks } from '$lib/services/admin-service';

export const load: PageLoad = async ({ fetch }) => {
	const { data, error: err, status } = await listDeletedTracks(fetch);
	if (!data) error(...classifyPageFailure(status, err ?? 'Failed to load'));
	return { tracks: data };
};
