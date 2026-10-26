<script lang="ts">
	import { Icons } from '$lib/components/ui/icons';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
	import AddToPlaylistDialog from '$lib/components/playlists/add-to-playlist-dialog.svelte';
	import TagPickerDialog from '$lib/components/tags/tag-picker-dialog.svelte';
	import type { TrackResponse } from '$lib/bindings/response/track/track-response';
	import TrackActionItems from './track-action-items.svelte';
	import FavoriteButton from './favorite-button.svelte';
	import DownloadButton from '$lib/components/offline/download-button.svelte';
	import { getDownloads } from '$lib/state/downloads.svelte';
	import { cn } from '$lib/utils';

	let { track }: { track: TrackResponse } = $props();

	let addToPlaylistOpen = $state(false);
	let tagsOpen = $state(false);

	const downloads = getDownloads();
	const downloaded = $derived(downloads.statusOf(track.id) !== null);
</script>

<AddToPlaylistDialog
	tracks={[track]}
	bind:open={addToPlaylistOpen}
	onClose={() => (addToPlaylistOpen = false)}
/>

<TagPickerDialog entity="track" entityId={track.id} bind:open={tagsOpen} />

<div class="flex items-center justify-end gap-0.5">
	<!--
		Hidden on mobile: in a list row it competed with the title for width and
		clipped names badly. Favouriting stays reachable from the player bar and
		the full-screen view, which both carry their own button.
	-->
	<FavoriteButton {track} class="hidden size-8 md:flex" />
	<!--
		Same width trade-off on mobile, so there it only appears once a download
		exists, to show its progress or that it is done. Starting one on a phone
		goes through the menu.
	-->
	<DownloadButton {track} class={cn('size-8', downloaded ? 'flex' : 'hidden md:flex')} />
	<DropdownMenu.Root>
		<DropdownMenu.Trigger>
			{#snippet child({ props })}
				<Button {...props} variant="ghost" size="icon" class="relative size-10 p-0 md:size-8">
					<span class="sr-only">Open menu</span>
					<Icons.More />
				</Button>
			{/snippet}
		</DropdownMenu.Trigger>
		<DropdownMenu.Content>
			<TrackActionItems
				{track}
				onAddToPlaylist={() => (addToPlaylistOpen = true)}
				onEditTags={() => (tagsOpen = true)}
			/>
		</DropdownMenu.Content>
	</DropdownMenu.Root>
</div>
