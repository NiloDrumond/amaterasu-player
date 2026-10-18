import type { LayoutLoad } from './$types';
import { error, redirect } from '@sveltejs/kit';
import { getCurrentUser } from '$lib/services/auth-service';
import { classifyGuardResult } from '$lib/services/auth-guard';
import { getRecentPlaylists } from '$lib/services/playlist-service';
import type { CurrentUserResponse } from '$lib/bindings/response/auth/current-user-response';
import type { RecentPlaylistResponse } from '$lib/bindings/response/playlist/recent-playlist-response';

type LoadData = {
	user: CurrentUserResponse;
	recentPlaylists: RecentPlaylistResponse[];
};
export const load: LayoutLoad = async ({ fetch, url }): Promise<LoadData> => {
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
	const { data: recent } = await getRecentPlaylists(fetch, 10);
	return { user, recentPlaylists: recent ?? [] };
};
