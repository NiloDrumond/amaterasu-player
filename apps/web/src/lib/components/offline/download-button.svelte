<script lang="ts">
	import { Button } from '$lib/components/ui/button';
	import { Icons } from '$lib/components/ui/icons';
	import { cn } from '$lib/utils';
	import { getDownloads } from '$lib/state/downloads.svelte';
	import type { TrackResponse } from '$lib/bindings/response/track/track-response';

	let { track, class: className }: { track: TrackResponse; class?: string } = $props();

	const downloads = getDownloads();
	const status = $derived(downloads.statusOf(track.id));
	const progress = $derived(downloads.progress[track.id] ?? 0);

	// The ring is drawn in a 20×20 box; its stroke length is the circumference.
	const RADIUS = 8;
	const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

	const label = $derived.by(() => {
		switch (status) {
			case 'queued':
				return downloads.isWaitingForWifi(track.id) ? 'Waiting for Wi-Fi' : 'Waiting to download';
			case 'downloading':
				return `Downloading, ${Math.round(progress * 100)}%`;
			case 'done':
				return 'Downloaded';
			case 'error':
				return 'Download failed, retry';
			default:
				return 'Download';
		}
	});

	function start(event: MouseEvent) {
		// Prevent row selection / playback when used inside a table row.
		event.stopPropagation();
		downloads.enqueueTrack(track);
	}
</script>

{#if downloads.canDownload(track.id)}
	<Button
		size="icon"
		variant="ghost"
		class={cn(status === 'error' && 'text-destructive', className)}
		onclick={start}
		aria-label={label}
		title={label}
	>
		{#if status === 'error'}
			<Icons.Warning />
		{:else}
			<Icons.Download />
		{/if}
	</Button>
{:else}
	<!--
		Not a button while queued, downloading or done: there is nothing to do yet,
		and removing a download belongs in the row's menu, not on a tap target that
		started it a moment ago.
	-->
	<span
		class={cn(
			// The Button sizes its icon to 16px; a plain span has to say so itself,
			// or the icon falls back to 1em and shrinks with the table's text.
			'shrink-0 items-center justify-center [&_svg]:size-4',
			status === 'done' && 'text-primary',
			className,
		)}
		role="img"
		aria-label={label}
		title={label}
	>
		{#if status === 'done'}
			<Icons.Downloaded />
		{:else}
			<svg
				viewBox="0 0 20 20"
				class={cn('size-4 -rotate-90', status === 'queued' && 'animate-pulse')}
			>
				<circle cx="10" cy="10" r={RADIUS} fill="none" stroke-width="2" class="stroke-muted" />
				<circle
					cx="10"
					cy="10"
					r={RADIUS}
					fill="none"
					stroke-width="2"
					stroke-linecap="round"
					class="stroke-primary transition-[stroke-dashoffset]"
					stroke-dasharray={CIRCUMFERENCE}
					stroke-dashoffset={CIRCUMFERENCE * (1 - progress)}
				/>
			</svg>
		{/if}
	</span>
{/if}
