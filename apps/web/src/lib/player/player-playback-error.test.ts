import { describe, expect, it } from 'vitest';
import type { TrackResponse } from '$lib/bindings/response/track/track-response';
import { PlayerState } from './player.svelte';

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
	it('skips to the next track and keeps playing', () => {
		const player = playing('a', 'b');

		expect(player.onPlaybackError()).toBe('skipped');

		expect(player.currentTrack?.id).toBe('b');
		expect(player.isPlaying).toBe(true);
	});

	it('stops at the end of the queue', () => {
		const player = playing('a');

		expect(player.onPlaybackError()).toBe('stopped');

		expect(player.isPlaying).toBe(false);
		expect(player.currentTrack?.id).toBe('a');
	});

	it('stops once a repeating queue has failed all the way round', () => {
		const player = playing('a', 'b', 'c');
		player.cycleRepeatMode();
		expect(player.repeatMode).toBe('all');

		expect(player.onPlaybackError()).toBe('skipped');
		expect(player.onPlaybackError()).toBe('skipped');
		expect(player.onPlaybackError()).toBe('stopped');

		expect(player.isPlaying).toBe(false);
	});

	it('counts only failures in a row', () => {
		const player = playing('a', 'b', 'c');
		player.cycleRepeatMode();

		player.onPlaybackError();
		player.onPlaybackError();
		player.onPlaybackStarted();

		expect(player.onPlaybackError()).toBe('skipped');
	});

	it('skips under repeat one rather than retrying the same failure', () => {
		const player = playing('a', 'b');
		player.cycleRepeatMode();
		player.cycleRepeatMode();
		expect(player.repeatMode).toBe('one');

		expect(player.onPlaybackError()).toBe('skipped');

		expect(player.currentTrack?.id).toBe('b');
	});

	it('honours stop after current', () => {
		const player = playing('a', 'b');
		player.toggleStopAfterCurrent();

		expect(player.onPlaybackError()).toBe('stopped');

		expect(player.currentTrack?.id).toBe('a');
		expect(player.stopAfterCurrent).toBe(false);
	});

	// A restored queue loads its current track's metadata on a cold launch, so an
	// offline start fails here with nothing playing and nothing to report.
	it('ignores a failure while nothing is playing', () => {
		const player = playing('a', 'b');
		player.toggle();

		expect(player.onPlaybackError()).toBe('ignored');

		expect(player.currentTrack?.id).toBe('a');
	});
});
