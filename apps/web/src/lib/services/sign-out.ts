import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import { clearPersistedPlayer } from '$lib/player/player-persistence.svelte';
import { signOut } from './auth-service';

/**
 * Leaves the app for the login page, taking the listener's queue along, so the
 * next account on a shared browser does not inherit it. Downloads stay: they are
 * costly to fetch again, and they are not shown anywhere without a session.
 *
 * The queue goes last. Until `goto` has unmounted the shell the player can still
 * save it, from a pending debounce or a track change while the request runs.
 */
export async function signOutAndLeave(fetch: typeof globalThis.fetch): Promise<void> {
	await signOut(fetch);
	await goto(resolve('/login'));
	clearPersistedPlayer();
}
