<script lang="ts">
	import { mediaUrl } from '$lib/config';
	import type { Snippet } from 'svelte';
	import type { TrackResponse } from '$lib/bindings/response/track/track-response';
	import { formatMilliseconds } from '$lib/utils/date';
	import TrackActions from './track-actions.svelte';

	type Props = {
		track: TrackResponse;
		/**
		 * Replaces the default track actions menu. A manual playlist passes its
		 * own so the row offers "remove from playlist" rather than acting on the
		 * track globally.
		 */
		actions?: Snippet;
	};
	let { track, actions }: Props = $props();

	// `artist` and `album` are both nullable on TrackResponse, and `coverUrl` is
	// nullable on the album — a track can legitimately have none of them.
	const secondary = $derived([track.artist?.name, track.album?.title].filter(Boolean).join(' · '));
</script>

<div class="flex items-center gap-3 px-3 py-2">
	{#if track.album?.coverUrl}
		<img
			src={mediaUrl(track.album.coverUrl)}
			alt=""
			class="size-10 shrink-0 rounded object-cover"
		/>
	{:else}
		<div class="size-10 shrink-0 rounded bg-muted"></div>
	{/if}

	<!--
		min-w-0 is load-bearing: without it the flex item refuses to shrink below
		its content width, so a long title pushes the duration and actions button
		off-screen instead of truncating.
	-->
	<div class="flex min-w-0 flex-1 flex-col">
		<span
			class="truncate text-sm group-data-[state=playing]/row:font-medium group-data-[state=playing]/row:text-primary"
		>
			{track.title}
		</span>
		{#if secondary}
			<span class="truncate text-xs text-muted-foreground">{secondary}</span>
		{/if}
	</div>

	<span class="shrink-0 text-xs text-muted-foreground tabular-nums">
		{formatMilliseconds(track.durationMs)}
	</span>

	<div class="shrink-0" data-no-focus>
		{#if actions}
			{@render actions()}
		{:else}
			<TrackActions {track} />
		{/if}
	</div>
</div>
