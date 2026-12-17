<script lang="ts">
	import type { PlaylistResponse } from '$lib/bindings/response/playlist/playlist-response';
	import PlaylistActions from './playlist-actions.svelte';

	type Props = { playlist: PlaylistResponse; onDeleted?: () => void };
	let { playlist, onDeleted }: Props = $props();

	const count = $derived(Number(playlist.trackCount));
</script>

<div class="flex items-center gap-3 px-3 py-2">
	<div class="flex min-w-0 flex-1 flex-col">
		<span class="truncate text-sm">{playlist.name}</span>
		<span class="truncate text-xs text-muted-foreground">
			{count}
			{count === 1 ? 'track' : 'tracks'}{playlist.playlistType === 'dynamic' ? ' · dynamic' : ''}
		</span>
	</div>

	<div class="shrink-0" data-no-focus>
		<PlaylistActions id={playlist.id} {onDeleted} />
	</div>
</div>
