import type { LayoutLoad } from './$types';
import { error, redirect } from '@sveltejs/kit';
import { getCurrentUser } from '$lib/services/auth-service';
import { startMediaTokens } from '$lib/services/media-token';
import { resolveSession } from '$lib/services/auth-guard';
import { readCachedUser } from '$lib/services/offline-identity';
import { getRecentPlaylists } from '$lib/services/playlist-service';
import { needsOnboarding } from '$lib/services/server-data';
import { SESSION_DEPENDENCY } from '$lib/state/session-recheck';
import type { CurrentUserResponse } from '$lib/bindings/response/auth/current-user-response';
import type { RecentPlaylistResponse } from '$lib/bindings/response/playlist/recent-playlist-response';

type LoadData = {
	user: CurrentUserResponse;
	recentPlaylists: RecentPlaylistResponse[];
	stale: boolean;
};
export const load: LayoutLoad = async ({ fetch, url, depends }): Promise<LoadData> => {
	depends(SESSION_DEPENDENCY);
	if (await needsOnboarding()) redirect(303, '/server');
	const { data: user, error: errorMessage, status } = await getCurrentUser(fetch);
	const session = resolveSession(status, user, readCachedUser());
	if (session.kind === 'login') {
		redirect(303, `/login?redirectTo=${url.pathname}`);
	}
	if (session.kind === 'offline') {
		error(503, { message: "You're offline", offline: true });
	}
	if (session.kind === 'error') {
		error(status && status >= 400 ? status : 500, errorMessage ?? 'Failed to load user');
	}
	// The server just failed to answer, so asking it for playlists can only fail too.
	if (session.stale) {
		return { user: session.user, recentPlaylists: [], stale: true };
	}
	// Before any page renders a cover or the player resolves a stream, so their
	// URLs carry the token. Cross-origin mode only; it never throws.
	const [{ data: recent }] = await Promise.all([getRecentPlaylists(fetch, 10), startMediaTokens()]);
	return { user: session.user, recentPlaylists: recent ?? [], stale: false };
};
