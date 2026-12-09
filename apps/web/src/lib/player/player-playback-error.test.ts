import { afterEach, describe, expect, it, vi } from 'vitest';
import { setApiBase } from '$lib/config';
import type { TrackResponse } from '$lib/bindings/response/track/track-response';
import { PlayerState } from './player.svelte';
import type { ResolvedUrl } from '$lib/offline/resolve-stream-url';

function track(id: string): TrackResponse {
	return {
		id,
		title: `Track ${id}`,
		artist: null,
		album: null,
		trackNo: null,
		disc: null,
		durationMs: 1000,
		format: 'flac',
		codec: 'flac',
		bitrate: null,
		filePath: `/music/${id}.flac`,
		originalTitle: null,
		originalArtist: null,
		originalAlbum: null,
		playCount: 0n,
		tags: [],
		favorite: false,
		createdAt: '2026-01-01T00:00:00Z',
	};
}

function playing(...ids: string[]) {
	const player = new PlayerState(async (t) => ({ url: `/stream/${t.id}`, isLocal: false }));
	player.playQueue(ids.map(track), 0);
	return player;
}

describe('a track the element cannot play', () => {
	it('skips to the next track and keeps playing', async () => {
		const player = playing('a', 'b');

		expect(await player.onPlaybackError()).toBe('skipped');

		expect(player.currentTrack?.id).toBe('b');
		expect(player.isPlaying).toBe(true);
	});

	it('stops at the end of the queue', async () => {
		const player = playing('a');

		expect(await player.onPlaybackError()).toBe('stopped');

		expect(player.isPlaying).toBe(false);
		expect(player.currentTrack?.id).toBe('a');
	});

	it('stops once a repeating queue has failed all the way round', async () => {
		const player = playing('a', 'b', 'c');
		player.cycleRepeatMode();
		expect(player.repeatMode).toBe('all');

		expect(await player.onPlaybackError()).toBe('skipped');
		expect(await player.onPlaybackError()).toBe('skipped');
		expect(await player.onPlaybackError()).toBe('stopped');

		expect(player.isPlaying).toBe(false);
	});

	it('counts only failures in a row', async () => {
		const player = playing('a', 'b', 'c');
		player.cycleRepeatMode();

		await player.onPlaybackError();
		await player.onPlaybackError();
		player.onPlaybackStarted();

		expect(await player.onPlaybackError()).toBe('skipped');
	});

	it('skips under repeat one rather than retrying the same failure', async () => {
		const player = playing('a', 'b');
		player.cycleRepeatMode();
		player.cycleRepeatMode();
		expect(player.repeatMode).toBe('one');

		expect(await player.onPlaybackError()).toBe('skipped');

		expect(player.currentTrack?.id).toBe('b');
	});

	it('honours stop after current', async () => {
		const player = playing('a', 'b');
		player.toggleStopAfterCurrent();

		expect(await player.onPlaybackError()).toBe('stopped');

		expect(player.currentTrack?.id).toBe('a');
		expect(player.stopAfterCurrent).toBe(false);
	});

	// A restored queue loads its current track's metadata on a cold launch, so an
	// offline start fails here with nothing playing and nothing to report.
	it('ignores a failure while nothing is playing', async () => {
		const player = playing('a', 'b');
		player.toggle();

		expect(await player.onPlaybackError()).toBe('ignored');

		expect(player.currentTrack?.id).toBe('a');
	});
});

describe('a remote track in cross-origin mode', () => {
	afterEach(() => {
		setApiBase('');
		vi.restoreAllMocks();
	});

	/** Streams with whichever media token is current; a refresh mints the next one. */
	function crossOrigin(...ids: string[]) {
		setApiBase('https://music.example');
		let token = 1;
		const refreshMediaToken = vi.fn(async (): Promise<string | null> => {
			token += 1;
			return String(token);
		});
		const player = new PlayerState(
			async (t): Promise<ResolvedUrl> => ({
				url: `/stream/${t.id}?token=${token}`,
				isLocal: false,
			}),
			undefined,
			refreshMediaToken,
		);
		player.playQueue(ids.map(track), 0);
		return { player, refreshMediaToken };
	}

	it('refreshes the media token and resumes at the same position on its first error', async () => {
		const { player, refreshMediaToken } = crossOrigin('a', 'b');
		await vi.waitFor(() => expect(player.streamUrl).toBe('/stream/a?token=1'));
		player.currentTime = 42;

		expect(await player.onPlaybackError()).toBe('retried');

		expect(refreshMediaToken).toHaveBeenCalledOnce();
		expect(player.currentTrack?.id).toBe('a');
		expect(player.isPlaying).toBe(true);
		expect(player.streamUrl).toBe('/stream/a?token=2');
		expect(player.takeResumePosition()).toBe(42);
		expect(player.takeResumePosition()).toBeNull();
	});

	// The element pauses itself when it fails, and the bar mirrors its pause
	// event into isPlaying before the fresh token arrives.
	it('keeps playing after the retry even though the failing element paused', async () => {
		const { player } = crossOrigin('a', 'b');
		await vi.waitFor(() => expect(player.streamUrl).toBe('/stream/a?token=1'));
		player.currentTime = 42;

		const outcome = player.onPlaybackError();
		player.isPlaying = false;

		expect(await outcome).toBe('retried');
		expect(player.isPlaying).toBe(true);
		expect(player.streamUrl).toBe('/stream/a?token=2');
		expect(player.takeResumePosition()).toBe(42);
	});

	it('skips a playing track whose element paused when no fresh token can be had', async () => {
		const { player, refreshMediaToken } = crossOrigin('a', 'b');
		refreshMediaToken.mockResolvedValueOnce(null);
		await vi.waitFor(() => expect(player.streamUrl).toBe('/stream/a?token=1'));

		const outcome = player.onPlaybackError();
		player.isPlaying = false;

		expect(await outcome).toBe('skipped');
		expect(player.currentTrack?.id).toBe('b');
		expect(player.isPlaying).toBe(true);
	});

	// A track that starts on an expired token spends its retry at once; once
	// the retried URL plays, a later expiry on the same track deserves another.
	it('retries again once the retried URL has played', async () => {
		const { player, refreshMediaToken } = crossOrigin('a', 'b');
		await vi.waitFor(() => expect(player.streamUrl).toBe('/stream/a?token=1'));

		expect(await player.onPlaybackError()).toBe('retried');
		player.onPlaybackStarted();
		player.currentTime = 84;

		expect(await player.onPlaybackError()).toBe('retried');

		expect(refreshMediaToken).toHaveBeenCalledTimes(2);
		expect(player.currentTrack?.id).toBe('a');
		expect(player.streamUrl).toBe('/stream/a?token=3');
		expect(player.takeResumePosition()).toBe(84);
	});

	// Story 10: a token that runs out while the track sits paused.
	it('refreshes the media token for a paused track and resumes there on the next play', async () => {
		const { player, refreshMediaToken } = crossOrigin('a', 'b');
		await vi.waitFor(() => expect(player.streamUrl).toBe('/stream/a?token=1'));
		player.currentTime = 42;
		player.toggle();

		expect(await player.onPlaybackError()).toBe('retried');

		expect(refreshMediaToken).toHaveBeenCalledOnce();
		expect(player.currentTrack?.id).toBe('a');
		expect(player.isPlaying).toBe(false);
		expect(player.streamUrl).toBe('/stream/a?token=2');
		expect(player.takeResumePosition()).toBe(42);
	});

	it('skips without reloading when no fresh token can be had', async () => {
		const { player, refreshMediaToken } = crossOrigin('a', 'b');
		refreshMediaToken.mockResolvedValueOnce(null);
		await vi.waitFor(() => expect(player.streamUrl).toBe('/stream/a?token=1'));

		expect(await player.onPlaybackError()).toBe('skipped');

		expect(player.currentTrack?.id).toBe('b');
		expect(player.takeResumePosition()).toBeNull();
	});

	it('leaves a paused track alone when no fresh token can be had', async () => {
		const { player, refreshMediaToken } = crossOrigin('a', 'b');
		refreshMediaToken.mockResolvedValueOnce(null);
		await vi.waitFor(() => expect(player.streamUrl).toBe('/stream/a?token=1'));
		player.toggle();

		expect(await player.onPlaybackError()).toBe('ignored');

		expect(player.currentTrack?.id).toBe('a');
		expect(player.streamUrl).toBe('/stream/a?token=1');
		expect(player.takeResumePosition()).toBeNull();
	});

	it('skips when the retried URL fails as well', async () => {
		const { player, refreshMediaToken } = crossOrigin('a', 'b');
		await vi.waitFor(() => expect(player.streamUrl).toBe('/stream/a?token=1'));

		expect(await player.onPlaybackError()).toBe('retried');
		expect(await player.onPlaybackError()).toBe('skipped');

		expect(refreshMediaToken).toHaveBeenCalledOnce();
		expect(player.currentTrack?.id).toBe('b');
		expect(player.isPlaying).toBe(true);
	});

	it('stops at the end of the queue when the retried URL fails as well', async () => {
		const { player } = crossOrigin('a');
		await vi.waitFor(() => expect(player.streamUrl).toBe('/stream/a?token=1'));

		expect(await player.onPlaybackError()).toBe('retried');
		expect(await player.onPlaybackError()).toBe('stopped');

		expect(player.isPlaying).toBe(false);
	});

	it('gives the next track its own retry', async () => {
		const { player, refreshMediaToken } = crossOrigin('a', 'b');
		await vi.waitFor(() => expect(player.streamUrl).toBe('/stream/a?token=1'));
		await player.onPlaybackError();
		await player.onPlaybackError();
		await vi.waitFor(() => expect(player.streamUrl).toBe('/stream/b?token=2'));

		expect(await player.onPlaybackError()).toBe('retried');

		expect(refreshMediaToken).toHaveBeenCalledTimes(2);
		expect(player.currentTrack?.id).toBe('b');
	});

	it('skips a downloaded track straight away', async () => {
		setApiBase('https://music.example');
		vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
		const refreshMediaToken = vi.fn(async () => 'fresh');
		const player = new PlayerState(
			async (t): Promise<ResolvedUrl> => ({ url: `blob:${t.id}`, isLocal: true }),
			undefined,
			refreshMediaToken,
		);
		player.playQueue([track('a'), track('b')], 0);
		await vi.waitFor(() => expect(player.streamUrl).toBe('blob:a'));

		expect(await player.onPlaybackError()).toBe('skipped');

		expect(refreshMediaToken).not.toHaveBeenCalled();
		expect(player.currentTrack?.id).toBe('b');
	});
});

describe('a remote track in the web deployment', () => {
	it('skips straight away without asking for a media token', async () => {
		const refreshMediaToken = vi.fn(async () => 'fresh');
		const player = new PlayerState(
			async (t): Promise<ResolvedUrl> => ({ url: `/stream/${t.id}`, isLocal: false }),
			undefined,
			refreshMediaToken,
		);
		player.playQueue([track('a'), track('b')], 0);
		await vi.waitFor(() => expect(player.streamUrl).toBe('/stream/a'));

		expect(await player.onPlaybackError()).toBe('skipped');

		expect(refreshMediaToken).not.toHaveBeenCalled();
		expect(player.currentTrack?.id).toBe('b');
	});
});
