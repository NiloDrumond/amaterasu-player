<script lang="ts">
	import { onDestroy } from 'svelte';
	import { invalidate } from '$app/navigation';
	import AppSidebar from '$lib/components/app-sidebar.svelte';
	import MobileTopBar from '$lib/components/mobile-top-bar.svelte';
	import PlayerBar from '$lib/components/player/player-bar.svelte';
	import CommandPalette from '$lib/components/search/command-palette.svelte';
	import * as Sidebar from '$lib/components/ui/sidebar';
	import { setPlayer } from '$lib/player/player.svelte';
	import {
		hydratePlayerFromStorage,
		setupPlayerPersistence,
	} from '$lib/player/player-persistence.svelte';
	import { getOfflineStorage } from '$lib/offline/offline-storage';
	import { getCurrentUser } from '$lib/services/auth-service';
	import { logger } from '$lib/services/logger';
	import { scrobbleTrack, setTrackFavorite } from '$lib/services/track-service';
	import { usePlayerShortcuts } from '$lib/shortcuts/player-shortcuts.svelte';
	import { createConnectivitySource } from '$lib/state/connectivity.svelte';
	import { getDownloads } from '$lib/state/downloads.svelte';
	import {
		clearAllFavoriteOverrides,
		clearFavoriteOverride,
		setFavoriteOverride,
	} from '$lib/state/favorites.svelte';
	import { Outbox, setOutbox } from '$lib/state/outbox';
	import { getVolume, initUserPreferences, setVolume } from '$lib/state/user-preferences.svelte';
	import { setPageHeading } from '$lib/state/page-heading.svelte';
	import {
		SESSION_DEPENDENCY,
		SessionRecheck,
		setSessionRecheck,
	} from '$lib/state/session-recheck';
	import { createVisibilitySource, intervalTimer } from '$lib/state/triggers';
	import { uuidV4 } from '$lib/utils/uuid';

	let { data, children } = $props();
	const outbox = new Outbox({
		connectivity: createConnectivitySource(),
		visibility: createVisibilitySource(),
		timer: intervalTimer,
		store: getOfflineStorage().store,
		scrobble: async (trackId, params) => (await scrobbleTrack(fetch, trackId, params)).status,
		favorite: async (trackId, favorite) => {
			const { status, error } = await setTrackFavorite(fetch, trackId, favorite);
			return { status, error };
		},
		overrides: {
			set: setFavoriteOverride,
			clear: clearFavoriteOverride,
			clearAll: clearAllFavoriteOverrides,
		},
		log: (message, context) => logger.warn(message, context),
		now: () => new Date(),
		newId: () => uuidV4(),
	});
	setOutbox(outbox);
	onDestroy(outbox.start());
	// Built at launch rather than by the first download button, so orphaned bytes
	// are reconciled away even in a session that downloads nothing.
	getDownloads();
	// The cached profile's id during a stale session, so plays made offline are
	// stamped with the account that made them.
	$effect(() => outbox.setAccount(data.user.id));
	onDestroy(() => outbox.setAccount(null));
	const player = setPlayer((play) => outbox.scrobble(play));
	setPageHeading();
	usePlayerShortcuts(player);
	// svelte-ignore state_referenced_locally
	initUserPreferences(data.user.preferences, { stale: data.stale });
	// svelte-ignore state_referenced_locally
	let wasStale = data.stale;
	$effect(() => {
		if (wasStale && !data.stale) initUserPreferences(data.user.preferences);
		wasStale = data.stale;
	});
	const recheck = new SessionRecheck({
		connectivity: createConnectivitySource(),
		visibility: createVisibilitySource(),
		probe: async () => (await getCurrentUser(fetch)).status,
		rerun: () => invalidate(SESSION_DEPENDENCY),
		timer: intervalTimer,
	});
	setSessionRecheck(recheck);
	$effect(() => recheck.setStale(data.stale));
	onDestroy(() => recheck.setStale(false));
	const initialVolume = getVolume();
	if (initialVolume !== null) {
		player.volume = initialVolume;
		player.previousVolume = initialVolume > 0 ? initialVolume : 1;
	}
	hydratePlayerFromStorage(player);
	setupPlayerPersistence(player);
	$effect(() => {
		const v = player.volume;
		if (v !== getVolume()) setVolume(v);
	});

	const pageTitle = $derived(
		player.currentTrack ? `Amaterasu Player - ${player.currentTrack.title}` : 'Amaterasu Player',
	);
</script>

<svelte:head>
	<title>{pageTitle}</title>
</svelte:head>

<Sidebar.Provider>
	<AppSidebar
		class={player.currentTrack ? 'pb-[calc(5rem+env(safe-area-inset-bottom))]' : undefined}
		user={data.user}
		recentPlaylists={data.recentPlaylists}
	/>
	<Sidebar.Inset
		class={player.currentTrack ? 'pb-[calc(5rem+env(safe-area-inset-bottom))]' : undefined}
	>
		<MobileTopBar />
		{@render children()}
	</Sidebar.Inset>
</Sidebar.Provider>
<PlayerBar />
<CommandPalette />
