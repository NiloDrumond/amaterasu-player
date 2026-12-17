<script lang="ts">
	import { useCoverUrl } from '$lib/offline/cover-url.svelte';
	import { albumCover } from '$lib/offline/resolve-cover-url';
	import { getPlayer } from '$lib/player/player.svelte';
	import { setupMediaSession } from '$lib/player/media-session.svelte';
	import { createVolumeWheelHandler } from '$lib/player/volume-wheel';
	import { Button } from '$lib/components/ui/button';
	import { formatMilliseconds } from '$lib/utils/date';
	import QueueDrawer from './queue-drawer.svelte';
	import PlayerFocused from './player-focused.svelte';
	import PlayerControls from './player-controls.svelte';
	import PlayerVolume from './player-volume.svelte';
	import PlayerSeek from './player-seek.svelte';
	import TrackActions from '$lib/components/tracks/track-actions.svelte';
	import FavoriteButton from '$lib/components/tracks/favorite-button.svelte';
	import MarqueeText from '$lib/components/ui/marquee-text.svelte';
	import { Icons } from '$lib/components/ui/icons';
	import { toast } from 'svelte-sonner';

	// One toast, replaced in place, so skipping a run of tracks does not stack them.
	const PLAYBACK_ERROR_TOAST = 'playback-error';

	const player = getPlayer();
	const onVolumeWheel = createVolumeWheelHandler(player);
	let audioEl = $state<HTMLAudioElement | null>(null);

	setupMediaSession(player, () => audioEl);

	const cover = useCoverUrl(() => albumCover(player.currentTrack?.album));

	$effect(() => {
		if (!audioEl) return;
		player.attachAudio(audioEl);
	});

	$effect(() => {
		if (!audioEl) return;
		// Depend on streamUrl so track switches re-issue play() against the new src;
		// changing `src` silently pauses the element without firing a pause event.
		// It is null while the next track resolves. Removing the attribute alone
		// leaves the old resource playing (and seekable to 0 by the track change),
		// so unload it explicitly, then wait for the new URL to play.
		if (!player.streamUrl) {
			audioEl.removeAttribute('src');
			audioEl.load();
			return;
		}
		if (player.isPlaying) {
			// A failed element rejects play() until it is reloaded, which would
			// leave a track stuck after the server came back.
			if (audioEl.error) audioEl.load();
			audioEl.play().catch((error: unknown) => {
				// AbortError is our own load() or pause() interrupting a pending
				// play, as on a quick skip. NotSupportedError is a track that failed
				// to load, which onAudioError handles. Only a refusal to play means
				// stopped.
				if (
					error instanceof DOMException &&
					(error.name === 'AbortError' || error.name === 'NotSupportedError')
				) {
					return;
				}
				player.isPlaying = false;
			});
		} else {
			audioEl.pause();
		}
	});

	async function onAudioError() {
		if (audioEl?.error?.code === MediaError.MEDIA_ERR_ABORTED) return;
		const title = player.currentTrack?.title;
		const outcome = await player.onPlaybackError();
		// A retry with a fresh media token is not a failure the listener sees.
		if (outcome === 'ignored' || outcome === 'retried') return;
		toast.error(`Couldn't play "${title}"`, { id: PLAYBACK_ERROR_TOAST });
	}

	/** A track retried with a fresh media token picks up where it failed. */
	function onLoadedMetadata() {
		const position = player.takeResumePosition();
		if (audioEl && position !== null) audioEl.currentTime = position;
	}

	function onBarClick(e: MouseEvent) {
		const target = e.target as HTMLElement | null;
		if (!target) return;
		if (target.closest('button, input, a, [role="menuitem"], [data-no-focus]')) return;
		player.openFocused();
	}
</script>

{#if player.currentTrack}
	<footer
		class="fixed inset-x-0 bottom-0 z-50 flex h-[calc(5rem+env(safe-area-inset-bottom))] cursor-pointer items-center gap-4 border-t bg-background px-4 pb-[env(safe-area-inset-bottom)]"
		onclick={onBarClick}
		onwheel={onVolumeWheel}
		role="presentation"
	>
		<!--
			`crossorigin` because attachAudio() routes this element through an
			analyser, and createMediaElementSource() on a cross-origin element
			without CORS approval outputs silence instead of throwing: it kills
			playback, not just the visualizer. Same-origin requests still send
			credentials under `anonymous`, so the cookie-authenticated stream is
			unaffected, and `blob:` URLs are same-origin. A cross-origin server
			(P6) must also send Access-Control-Allow-Origin and put the credential
			in the URL, since a cookie will not cross origins.
		-->
		<audio
			bind:this={audioEl}
			crossorigin="anonymous"
			src={player.streamUrl}
			bind:currentTime={player.currentTime}
			bind:duration={player.duration}
			bind:volume={player.volume}
			onplay={() => {
				player.isPlaying = true;
				player.resumeAudioContext();
			}}
			onpause={() => (player.isPlaying = false)}
			onplaying={() => player.onPlaybackStarted()}
			onerror={onAudioError}
			onloadedmetadata={onLoadedMetadata}
			ontimeupdate={() => player.maybeScrobble()}
			onended={() => player.onEnded()}
			preload="metadata"
		></audio>

		<div class="flex min-w-0 flex-1 items-center gap-3">
			{#if cover.url && player.currentTrack.album}
				<a href="/albums/{player.currentTrack.album.id}" class="shrink-0" data-no-focus>
					<img src={cover.url} class="size-12 rounded" alt="" />
				</a>
			{/if}
			<div class="flex min-w-0 flex-col">
				<MarqueeText text={player.currentTrack.title} class="font-medium" />
				{#if player.currentTrack.artist}
					<a
						href="/artists/{player.currentTrack.artist.id}"
						class="w-fit truncate text-sm text-muted-foreground transition-colors hover:text-foreground"
						data-no-focus
					>
						{player.currentTrack.artist.name}
					</a>
				{/if}
			</div>
		</div>

		<div class="hidden items-center gap-1 md:flex">
			<PlayerControls />
		</div>

		<!--
			Mobile controls, grouped so the footer's `gap-4` applies once — between
			the track text and this pair — rather than also pushing these two
			buttons apart. Mobile-only: on desktop the favourite is the one inside
			`TrackActions` over on the right, so a second one here was a duplicate.

			Transport is play/pause only: skip lives in the full-screen view and in
			the notification shade. `data-no-focus` keeps the footer's click handler
			from also expanding the player when either button is tapped.
		-->
		<div class="flex shrink-0 items-center gap-0.5 md:hidden" data-no-focus>
			<FavoriteButton track={player.currentTrack} class="size-10" />
			<Button
				size="icon"
				variant="ghost"
				class="size-10 shrink-0"
				onclick={() => player.toggle()}
				aria-label={player.isPlaying ? 'Pause' : 'Play'}
			>
				{#if player.isPlaying}
					<Icons.Pause />
				{:else}
					<Icons.Play />
				{/if}
			</Button>
		</div>

		<div class="hidden flex-1 items-center justify-end gap-2 md:flex">
			<p class="text-xs text-muted-foreground tabular-nums">
				<span class="w-12 text-right">
					{formatMilliseconds(player.currentTime * 1000)}
				</span>
				/
				<span class="w-12">
					{formatMilliseconds((player.duration || 0) * 1000)}
				</span>
			</p>

			<PlayerVolume />

			{#if player.currentTrack}
				<div data-no-focus>
					<TrackActions track={player.currentTrack} />
				</div>
			{/if}

			<Button
				size="icon"
				variant="ghost"
				onclick={() => player.toggleQueue()}
				aria-label="Toggle queue"
				aria-pressed={player.queueOpen}
			>
				<Icons.Playlist />
			</Button>
		</div>

		<PlayerSeek variant="bar" />
	</footer>
	<QueueDrawer />
	<PlayerFocused />
{/if}
