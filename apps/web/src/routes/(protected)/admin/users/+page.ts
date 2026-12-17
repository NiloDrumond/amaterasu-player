import { extractPaginationFromUrl } from '$lib/utils/pagination';
import type { PageLoad } from './$types';
import { getAdminUsers } from '$lib/services/admin-service';
import { error } from '@sveltejs/kit';
import { classifyPageFailure } from '$lib/services/auth-guard';

export const load: PageLoad = async ({ fetch, url }) => {
	const { limit, offset, page } = extractPaginationFromUrl(url);
	const {
		data: users,
		error: errorMessage,
		status,
	} = await getAdminUsers(fetch, { limit, offset });

	if (!users) {
		error(...classifyPageFailure(status, errorMessage ?? 'Failed to load users'));
	}

	return { users, page };
};
