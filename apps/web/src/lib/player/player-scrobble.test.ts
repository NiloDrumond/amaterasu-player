import { describe, expect, it, vi } from 'vitest';
import type { TrackResponse } from '$lib/bindings/response/track/track-response';
import { PlayerState } from './player.svelte';

function track(id: string, durationMs: number): TrackResponse {
	return {
		id,
		title: `Track ${id}`,
		artist: null,
		album: null,
		trackNo: null,
		disc: null,
		durationMs,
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

const remote = async (t: TrackResponse) => ({ url: `remote:${t.id}`, isLocal: false });

describe('PlayerState scrobbling', () => {
	it('hands the play, with its context, to the scrobbler once past halfway', () => {
		const scrobble = vi.fn();
		const player = new PlayerState(remote, scrobble);
		player.playQueue([track('a', 100_000)], 0, { albumId: 'album-1' });

		player.currentTime = 49;
		player.maybeScrobble();
		expect(scrobble).not.toHaveBeenCalled();

		player.currentTime = 51;
		player.maybeScrobble();
		player.currentTime = 60;
		player.maybeScrobble();

		expect(scrobble).toHaveBeenCalledOnce();
		expect(scrobble).toHaveBeenCalledWith({
			trackId: 'a',
			contextAlbumId: 'album-1',
			contextPlaylistId: null,
		});
	});
});
