<script lang="ts">
	import { useCoverUrl } from '$lib/offline/cover-url.svelte';
	import { albumCover } from '$lib/offline/resolve-cover-url';
	import { getPlayer } from '$lib/player/player.svelte';
	import { createVolumeWheelHandler } from '$lib/player/volume-wheel';
	import { fade } from 'svelte/transition';
	import { formatMilliseconds } from '$lib/utils/date';
	import { cn } from '$lib/utils';
	import { useShortcut } from '$lib/shortcuts/shortcuts.svelte';
	import { IdleTimer } from '$lib/player/idle-timer.svelte';
	import PlayerControls from './player-controls.svelte';
	import PlayerVolume from './player-volume.svelte';
	import PlayerSeek from './player-seek.svelte';
	import TrackActions from '$lib/components/tracks/track-actions.svelte';
	import FavoriteButton from '$lib/components/tracks/favorite-button.svelte';
	import { Button } from '$lib/components/ui/button';
	import MarqueeText from '$lib/components/ui/marquee-text.svelte';
	import { Icons } from '$lib/components/ui/icons';

	const player = getPlayer();
	const onVolumeWheel = createVolumeWheelHandler(player);
	const cover = useCoverUrl(() => albumCover(player.currentTrack?.album));

	const IDLE_MS = 5000;
	// Controls only fade during playback. Paused, the view is something you are
	// looking at rather than listening to — and the one control you reach for
	// next is the transport that would have faded out.
	const idleTimer = new IdleTimer(IDLE_MS, () => player.focusedOpen && player.isPlaying);
	const idle = $derived(idleTimer.idle);

	$effect(() => {
		// Reading both here is what makes pausing bring the controls straight back
		// rather than leaving them hidden until the next pointer movement.
		if (!player.focusedOpen || !player.isPlaying) {
			idleTimer.stop();
			return;
		}
		idleTimer.poke();
		return () => idleTimer.stop();
	});

	useShortcut({
		id: 'focused.close',
		keys: 'Escape',
		when: () => player.focusedOpen,
		handler: () => player.closeFocused(),
	});

	function onBackdropClick(e: MouseEvent) {
		if (e.target === e.currentTarget) player.closeFocused();
	}
</script>

{#if player.focusedOpen && player.currentTrack}
	<div
		class={cn(
			'fixed inset-0 z-[60] flex flex-col items-center justify-center gap-4 bg-background p-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))] md:gap-8 md:p-8 md:pt-8 md:pb-8',
			idle && 'cursor-none',
		)}
		onmousemove={() => idleTimer.poke()}
		onpointerdown={() => idleTimer.poke()}
		onclick={onBackdropClick}
		onwheel={onVolumeWheel}
		role="presentation"
		transition:fade={{ duration: 150 }}
	>
		<Button
			size="icon"
			variant="ghost"
			class={cn(
				'absolute top-[calc(1.5rem+env(safe-area-inset-top))] right-6 size-10 transition-opacity duration-500 md:top-6 md:size-8',
				idle && 'pointer-events-none opacity-0',
			)}
			onclick={() => player.closeFocused()}
			aria-label="Close focused view"
		>
			<Icons.Close />
		</Button>

		{#if cover.url}
			<img
				src={cover.url}
				alt=""
				class="aspect-square max-h-[60vh] w-auto rounded-lg object-cover shadow-2xl"
			/>
		{:else}
			<div
				class="aspect-square max-h-[60vh] w-full max-w-[60vh] rounded-lg bg-muted shadow-2xl"
			></div>
		{/if}

		<!--
			`max-w-full` on this column is load-bearing. With `align-items: center`
			above, its width is shrink-to-fit, whose floor is its min-content size —
			and nothing inside reduces that below the title's full width. Uncapped it
			grows past the screen, so the row's own `max-w-full` has nothing smaller
			to clamp to and the title neither truncates nor scrolls.
		-->
		<div class="flex max-w-full flex-col items-center gap-1 text-center">
			<div class="flex max-w-full min-w-0 items-center gap-2">
				<MarqueeText
					text={player.currentTrack.title}
					class="min-w-0 text-xl font-semibold md:text-3xl"
				/>
				<FavoriteButton track={player.currentTrack} class="size-9 shrink-0" />
			</div>
			{#if player.currentTrack.artist}
				<span class="text-base text-muted-foreground md:text-lg">
					{player.currentTrack.artist.name}
				</span>
			{/if}
		</div>

		<div class="flex w-full max-w-2xl flex-col gap-2">
			<PlayerSeek variant="expanded" />
			<div
				class={cn(
					'flex justify-between text-xs text-muted-foreground tabular-nums transition-opacity duration-500',
					idle && 'opacity-0',
				)}
			>
				<span>{formatMilliseconds(player.currentTime * 1000)}</span>
				<span>{formatMilliseconds((player.duration || 0) * 1000)}</span>
			</div>
		</div>

		<div
			class={cn(
				'flex flex-col items-center gap-3 transition-opacity duration-500',
				idle && 'pointer-events-none opacity-0',
			)}
		>
			<div class="flex items-center gap-2">
				<PlayerControls />
			</div>
			<div class="flex items-center gap-2">
				<div class="hidden md:flex md:items-center md:gap-2">
					<PlayerVolume />
				</div>
				<Button
					size="icon"
					variant="ghost"
					onclick={() => player.toggleQueue()}
					aria-label="Toggle queue"
					aria-pressed={player.queueOpen}
				>
					<Icons.Playlist />
				</Button>
				{#if player.currentTrack}
					<TrackActions track={player.currentTrack} />
				{/if}
			</div>
		</div>
	</div>
{/if}
