<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { Button } from '$lib/components/ui/button';
	import { Icons } from '$lib/components/ui/icons';
	import { cn } from '$lib/utils';
	import { favoriteTrack, unfavoriteTrack } from '$lib/services/track-service';
	import {
		clearFavoriteOverride,
		isFavorited,
		setFavoriteOverride,
	} from '$lib/state/favorites.svelte';
	import { getOutbox } from '$lib/state/outbox';
	import type { TrackResponse } from '$lib/bindings/response/track/track-response';

	let { track, class: className }: { track: TrackResponse; class?: string } = $props();

	// Derived from the prop, so an instance that outlives a track change — the
	// player bar's — follows the new song instead of keeping the old heart.
	// Toggles go to a shared store rather than local state so the other buttons
	// showing the same track update with it.
	const favorited = $derived(isFavorited(track));
	let pending = $state(false);
	const outbox = getOutbox();

	/**
	 * Sends the change through the Outbox, which keeps it when the server does
	 * not answer. Outside the protected shell there is none, so a failure
	 * reverts. Answers the error to show.
	 */
	async function send(id: string, next: boolean): Promise<string | null> {
		if (outbox) return outbox.favorite(id, next);
		setFavoriteOverride(id, next);
		const { error } = next ? await favoriteTrack(fetch, id) : await unfavoriteTrack(fetch, id);
		if (error) clearFavoriteOverride(id);
		return error;
	}

	async function toggle(event: MouseEvent) {
		// Prevent row selection / playback when used inside a table row.
		event.stopPropagation();
		if (pending) return;

		pending = true;
		const error = await send(track.id, !favorited);
		pending = false;
		if (error) toast.error(error);
	}
</script>

<Button
	size="icon"
	variant="ghost"
	class={cn(favorited && 'text-primary', className)}
	onclick={toggle}
	aria-label={favorited ? 'Remove from favorites' : 'Add to favorites'}
	aria-pressed={favorited}
>
	<Icons.Heart weight={favorited ? 'fill' : 'regular'} />
</Button>
