import type { LayoutLoad } from './$types';
import { error, redirect } from '@sveltejs/kit';
import { getCurrentUser } from '$lib/services/auth-service';
import { classifyGuardResult } from '$lib/services/auth-guard';
import { getReviewCounts } from '$lib/services/admin-service';

export const load: LayoutLoad = async ({ fetch, url }) => {
	const { data: user, error: errorMessage, status } = await getCurrentUser(fetch);
	const outcome = classifyGuardResult(status);
	if (outcome === 'login') {
		redirect(303, `/login?redirectTo=${url.pathname}`);
	}
	if (outcome === 'offline') {
		error(503, { message: "You're offline", offline: true });
	}
	if (outcome === 'error') {
		error(status && status >= 400 ? status : 500, errorMessage ?? 'Failed to load user');
	}
	if (!user) {
		error(500, 'Failed to load user');
	}
	if (user.role !== 'admin') {
		error(403, 'Admin only');
	}
	const { data: reviewCounts } = await getReviewCounts(fetch);
	return { user, reviewCounts };
};
