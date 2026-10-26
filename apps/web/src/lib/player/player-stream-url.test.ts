import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TrackResponse } from '$lib/bindings/response/track/track-response';
import { remoteStreamUrl, type ResolvedUrl } from '$lib/offline/resolve-stream-url';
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

/** Every call mints a fresh local URL, the way `BlobStore.getUrl` does. */
function localResolver() {
	let minted = 0;
	return vi.fn(
		async (t: TrackResponse): Promise<ResolvedUrl> => ({
			url: `blob:${t.id}/${++minted}`,
			isLocal: true,
		}),
	);
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe('PlayerState stream URL', () => {
	it('plays the URL the resolver returns for the current track', async () => {
		const player = new PlayerState(async (t) => ({ url: `remote:${t.id}`, isLocal: false }));

		player.playQueue([track('a'), track('b')], 1);

		await vi.waitFor(() => expect(player.streamUrl).toBe('remote:b'));
	});

	it('streams the track when the resolver rejects', async () => {
		const player = new PlayerState(async () => {
			throw new ReferenceError('indexedDB is not defined');
		});

		player.playQueue([track('a')], 0);

		await vi.waitFor(() => expect(player.streamUrl).toBe(remoteStreamUrl('a')));
	});

	it('resolving twice for the same track yields one assignment', async () => {
		// Assigning `src` restarts the element. Queue edits that leave the current
		// track in place must not hand it a fresh object URL for the same bytes.
		const resolve = localResolver();
		const player = new PlayerState(resolve);
		player.playQueue([track('a'), track('b')], 0);
		await vi.waitFor(() => expect(player.streamUrl).toBe('blob:a/1'));

		player.playLater([track('c')]);
		player.reorder(2, 1);
		await new Promise((r) => setTimeout(r, 0));

		expect(resolve).toHaveBeenCalledTimes(1);
		expect(player.streamUrl).toBe('blob:a/1');
	});

	it('the previous object URL is revoked when the track changes', async () => {
		// An unrevoked object URL keeps the whole file alive in memory.
		const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
		const player = new PlayerState(localResolver());
		player.playQueue([track('a'), track('b')], 0);
		await vi.waitFor(() => expect(player.streamUrl).toBe('blob:a/1'));

		player.next();
		await vi.waitFor(() => expect(player.streamUrl).toBe('blob:b/2'));

		expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:a/1');
	});

	it('a resolution that lands after the track changed is dropped and revoked', async () => {
		const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
		let releaseA!: () => void;
		const resolve = vi.fn(async (t: TrackResponse): Promise<ResolvedUrl> => {
			if (t.id === 'a') await new Promise<void>((r) => (releaseA = r));
			return { url: `blob:${t.id}`, isLocal: true };
		});
		const player = new PlayerState(resolve);
		player.playQueue([track('a'), track('b')], 0);

		player.next();
		await vi.waitFor(() => expect(player.streamUrl).toBe('blob:b'));
		releaseA();
		await new Promise((r) => setTimeout(r, 0));

		expect(player.streamUrl).toBe('blob:b');
		expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:a');
	});

	it('teardown revokes the current object URL', async () => {
		const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
		const player = new PlayerState(localResolver());
		player.playQueue([track('a')], 0);
		await vi.waitFor(() => expect(player.streamUrl).toBe('blob:a/1'));

		player.destroy();

		expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:a/1');
	});

	it('never revokes a URL it did not create', async () => {
		const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
		const player = new PlayerState(async (t) => ({ url: `remote:${t.id}`, isLocal: false }));
		player.playQueue([track('a'), track('b')], 0);
		await vi.waitFor(() => expect(player.streamUrl).toBe('remote:a'));

		player.next();
		await vi.waitFor(() => expect(player.streamUrl).toBe('remote:b'));
		player.destroy();

		expect(revoke).not.toHaveBeenCalled();
	});
});
