import { error } from '@sveltejs/kit';
import type { PageLoad } from './$types';
import { classifyPageFailure } from '$lib/services/auth-guard';
import { isServerUnreachable } from '$lib/utils/gateway-failure';
import {
	getForgottenFavorites,
	getListenAgain,
	getPinnedPlaylists,
	getRecentlyAddedAlbums,
} from '$lib/services/home-service';
import type { AlbumResponse } from '$lib/bindings/response/album/album-response';
import type { HomeItemResponse } from '$lib/bindings/response/me/home-item-response';
import type { PlaylistResponse } from '$lib/bindings/response/playlist/playlist-response';

type LoadData = {
	pinnedPlaylists: PlaylistResponse[];
	listenAgain: HomeItemResponse[];
	forgottenFavorites: HomeItemResponse[];
	recentlyAdded: AlbumResponse[];
};

export const load: PageLoad = async ({ fetch }): Promise<LoadData> => {
	const [pinned, listenAgain, forgotten, recentlyAdded] = await Promise.all([
		getPinnedPlaylists(fetch),
		getListenAgain(fetch, 20),
		getForgottenFavorites(fetch, 20),
		getRecentlyAddedAlbums(fetch, 20),
	]);
	// A section the Server fails to answer stays empty, but an unreachable
	// Server gets the offline page every other route shows, with its way to
	// the Downloads, rather than a page of empty sections.
	const offline = [pinned, listenAgain, forgotten, recentlyAdded].find((r) =>
		isServerUnreachable(r.status),
	);
	if (offline) error(...classifyPageFailure(offline.status, offline.error));

	return {
		pinnedPlaylists: pinned.data ?? [],
		listenAgain: listenAgain.data ?? [],
		forgottenFavorites: forgotten.data ?? [],
		recentlyAdded: recentlyAdded.data ?? [],
	};
};
