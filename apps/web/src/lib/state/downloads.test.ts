import { describe, expect, it, vi } from 'vitest';
import type { TrackResponse } from '$lib/bindings/response/track/track-response';
import type { TranscodeProfile } from '$lib/bindings/response/transcode/transcode-profile';
import { FetchIntoError, MemoryBlobStore } from '$lib/offline/blob-store';
import { MemoryOfflineStore } from '$lib/offline/memory-offline-store';
import { readGroup, readLibrary } from '$lib/offline/offline-library';
import { Downloads, type DownloadDeps } from './downloads.svelte';
import type { NetworkKind } from './network-kind';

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

/** A 200 response whose body arrives as `chunks` chunks of 10 bytes. */
function audio(chunks = 3): Response {
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			for (let i = 0; i < chunks; i++) controller.enqueue(new Uint8Array(10));
			controller.close();
		},
	});
	return new Response(body, { headers: { 'Content-Length': String(chunks * 10) } });
}

/** A 200 response of `size` bytes whose body stays open until the test writes it. */
function heldAudio(size: number) {
	let body!: ReadableStreamDefaultController<Uint8Array>;
	const response = new Response(
		new ReadableStream<Uint8Array>({
			start(controller) {
				body = controller;
			},
		}),
		{ headers: { 'Content-Length': String(size) } },
	);
	return {
		response,
		write: (bytes: number) => body.enqueue(new Uint8Array(bytes)),
		finish: () => body.close(),
	};
}

/** The track id in a `/api/tracks/{id}/download` URL. */
function trackIdOf(url: RequestInfo | URL): string {
	return String(url).match(/\/api\/tracks\/([^/]+)\//)?.[1] ?? '';
}

/** Lets everything already resolved run, so a test can assert what did not happen. */
function flush(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve));
}

/** A network-kind source the test switches by hand. */
function fakeNetwork(initial: NetworkKind | null = 'wifi') {
	let kind = initial;
	const listeners = new Set<(kind: NetworkKind) => void>();
	return {
		current: () => kind,
		subscribe(onChange: (kind: NetworkKind) => void) {
			listeners.add(onChange);
			return () => listeners.delete(onChange);
		},
		set(next: NetworkKind) {
			kind = next;
			for (const listener of listeners) listener(next);
		},
	};
}

/** The Wi-Fi only device setting, in memory. */
function wifiOnlySetting(initial: boolean) {
	let on = initial;
	return { get: vi.fn(async () => on), set: vi.fn(async (next: boolean) => void (on = next)) };
}

/**
 * A queue over in-memory stores. The blob store downloads with the same `fetch`
 * the queue is given, so one mock serves tracks and covers alike.
 */
function setup(overrides: Partial<DownloadDeps> = {}) {
	const fetch = overrides.fetch ?? vi.fn<typeof globalThis.fetch>(async () => audio());
	const deps = {
		store: new MemoryOfflineStore(),
		blobs: new MemoryBlobStore(fetch),
		fetch,
		requestPersistence: vi.fn(async () => true),
		delay: vi.fn(async (_ms: number) => {}),
		downloadProfile: vi.fn(async (): Promise<TranscodeProfile> => 'mp3-320'),
		network: fakeNetwork('wifi'),
		wifiOnly: wifiOnlySetting(true),
		...overrides,
	};
	return { deps, downloads: new Downloads(deps) };
}

describe('Downloads', () => {
	it('ends a track done, with full progress and a stored record', async () => {
		const { deps, downloads } = setup();

		downloads.enqueueTrack(track('a'));

		await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
		expect(downloads.progress['a']).toBe(1);
		const record = await deps.store.getDownload('a');
		expect(record).toMatchObject({ status: 'done', bytes: 30 });
		expect(record?.track.id).toBe('a');
		expect(await deps.blobs.has(record?.blobKey ?? '')).toBe(true);
	});

	describe('download profile', () => {
		it.each(['mp3-320', 'opus-128', 'original'] as const)(
			'fetches with the current setting, %s, and records it',
			async (profile) => {
				const { deps, downloads } = setup({ downloadProfile: async () => profile });

				downloads.enqueueTrack(track('a'));

				await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
				expect(deps.fetch).toHaveBeenCalledWith(
					`/api/tracks/a/download?profile=${profile}`,
					expect.anything(),
				);
				expect((await deps.store.getDownload('a'))?.profile).toBe(profile);
			},
		);

		it('reads the setting when a track starts, not when it was queued', async () => {
			let profile: TranscodeProfile = 'mp3-320';
			const held = { a: heldAudio(10), b: heldAudio(10) };
			const fetchMock = vi.fn<typeof fetch>(async (url) => {
				const id = trackIdOf(url);
				return id === 'a' || id === 'b' ? held[id].response : audio();
			});
			const { deps, downloads } = setup({
				fetch: fetchMock,
				downloadProfile: async () => profile,
			});

			// Two run at once; the third waits for a slot.
			downloads.enqueueTrack(track('a'));
			downloads.enqueueTrack(track('b'));
			downloads.enqueueTrack(track('c'));
			await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
			profile = 'opus-128';
			for (const { write, finish } of Object.values(held)) {
				write(10);
				finish();
			}
			await vi.waitFor(() => expect(downloads.statusOfAll(['a', 'b', 'c'])).toBe('done'));

			expect((await deps.store.getDownload('a'))?.profile).toBe('mp3-320');
			expect((await deps.store.getDownload('b'))?.profile).toBe('mp3-320');
			expect((await deps.store.getDownload('c'))?.profile).toBe('opus-128');
		});

		it('leaves existing records as they are when the setting changes', async () => {
			let profile: TranscodeProfile = 'original';
			const fetchMock = vi.fn<typeof fetch>(async () => audio());
			const { deps, downloads } = setup({
				fetch: fetchMock,
				downloadProfile: async () => profile,
			});
			downloads.enqueueTrack(track('a'));
			await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
			const before = await deps.store.getDownload('a');
			fetchMock.mockClear();

			profile = 'opus-128';
			downloads.enqueueTrack(track('a'));
			downloads.enqueueTrack(track('b'));
			await vi.waitFor(() => expect(downloads.statusOf('b')).toBe('done'));

			expect(await deps.store.getDownload('a')).toEqual(before);
			expect(before?.profile).toBe('original');
			expect(fetchMock.mock.calls.map(([url]) => trackIdOf(url))).toEqual(['b']);
		});
	});

	it('requests persistence once, before the first byte', async () => {
		const calls: string[] = [];
		const { downloads } = setup({
			requestPersistence: vi.fn(async () => {
				calls.push('persist');
				return true;
			}),
			fetch: vi.fn<typeof fetch>(async () => {
				calls.push('fetch');
				return audio();
			}),
		});

		downloads.enqueueTrack(track('a'));
		await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
		downloads.enqueueTrack(track('b'));
		await vi.waitFor(() => expect(downloads.statusOf('b')).toBe('done'));

		expect(calls).toEqual(['persist', 'fetch', 'fetch']);
	});

	it('leaves a track re-downloadable when its blob write fails', async () => {
		const fetch = vi.fn<typeof globalThis.fetch>(async () => audio());
		const blobs = new MemoryBlobStore(fetch);
		const fetchInto = vi
			.spyOn(blobs, 'fetchInto')
			.mockRejectedValueOnce(new FetchIntoError({ kind: 'storage' }))
			.mockImplementation(MemoryBlobStore.prototype.fetchInto);
		const { deps, downloads } = setup({ blobs, fetch });

		downloads.enqueueTrack(track('a'));
		await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('error'));

		// No record at all: the store is the offline library, and a record claiming
		// bytes that are not there would list the track as available.
		expect(await deps.store.getDownload('a')).toBeNull();

		downloads.enqueueTrack(track('a'));
		await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
		expect(fetchInto).toHaveBeenCalledTimes(2);
		expect((await deps.store.getDownload('a'))?.status).toBe('done');
	});

	it('does not fetch a done track again when it is re-enqueued', async () => {
		const { deps, downloads } = setup();
		downloads.enqueueTrack(track('a'));
		await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));

		downloads.enqueueTrack(track('a'));
		await Promise.resolve();

		expect(downloads.statusOf('a')).toBe('done');
		expect(deps.fetch).toHaveBeenCalledTimes(1);
	});

	it('reads a track an earlier session downloaded as done', async () => {
		const first = setup();
		first.downloads.enqueueTrack(track('a'));
		await vi.waitFor(() => expect(first.downloads.statusOf('a')).toBe('done'));

		// A fresh queue over the same stores, as after a reload.
		const later = new Downloads(first.deps);

		await vi.waitFor(() => expect(later.statusOf('a')).toBe('done'));
	});

	it('does not fetch a track an earlier session downloaded, even before it has loaded', async () => {
		const first = setup();
		first.downloads.enqueueTrack(track('a'));
		await vi.waitFor(() => expect(first.downloads.statusOf('a')).toBe('done'));

		const fetchAgain = vi.fn<typeof fetch>(async () => audio());
		const later = new Downloads({ ...first.deps, fetch: fetchAgain });
		// Enqueued straight away, before the queue has read the store.
		later.enqueueTrack(track('a'));

		await vi.waitFor(() => expect(later.statusOf('a')).toBe('done'));
		expect(fetchAgain).not.toHaveBeenCalled();
		// The blob store downloads with the first queue's fetch: it fetched only once.
		expect(first.deps.fetch).toHaveBeenCalledTimes(1);
	});

	it('deletes bytes no record names at launch, before the first download starts', async () => {
		const log: string[] = [];
		class LoggedBlobStore extends MemoryBlobStore {
			override fetchInto(...args: Parameters<MemoryBlobStore['fetchInto']>) {
				log.push(`fetch ${args[0]}`);
				return super.fetchInto(...args);
			}
			override delete(key: string) {
				log.push(`delete ${key}`);
				return super.delete(key);
			}
		}
		const fetch = vi.fn<typeof globalThis.fetch>(async () => audio());
		const blobs = new LoggedBlobStore(fetch);
		const store = new MemoryOfflineStore();
		// Left by an earlier session: one download with its record, and bytes without one.
		const never = new AbortController().signal;
		await blobs.fetchInto('track:a', '/a', never, () => {});
		await store.putDownload({
			trackId: 'a',
			status: 'done',
			profile: 'mp3-320',
			bytes: 30,
			blobKey: 'track:a',
			groupId: null,
			track: track('a'),
		});
		await blobs.fetchInto('track:orphan', '/orphan', never, () => {});
		log.length = 0;

		const { downloads } = setup({ fetch, blobs, store });
		// Enqueued straight away, before the launch has reconciled.
		downloads.enqueueTrack(track('b'));

		await vi.waitFor(() => expect(downloads.statusOf('b')).toBe('done'));
		expect(log).toEqual(['delete track:orphan', 'fetch track:b']);
		expect((await blobs.keys()).sort()).toEqual(['track:a', 'track:b']);
	});

	it('removes both the record and the blob', async () => {
		const { deps, downloads } = setup();
		downloads.enqueueTrack(track('a'));
		await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
		const blobKey = (await deps.store.getDownload('a'))?.blobKey ?? '';
		expect(await deps.blobs.has(blobKey)).toBe(true);

		await downloads.remove('a');

		expect(await deps.store.getDownload('a')).toBeNull();
		expect(await deps.blobs.has(blobKey)).toBe(false);
		expect(downloads.statusOf('a')).toBeNull();
	});

	it('runs two downloads at once and starts the third when one finishes', async () => {
		const gates = new Map<string, (response: Response) => void>();
		const fetchTrack = vi.fn<typeof fetch>(
			(url) => new Promise((resolve) => gates.set(trackIdOf(url), resolve)),
		);
		const { downloads } = setup({ fetch: fetchTrack });

		downloads.enqueueTrack(track('a'));
		downloads.enqueueTrack(track('b'));
		downloads.enqueueTrack(track('c'));

		await vi.waitFor(() => expect(gates.size).toBe(2));
		await flush();
		expect([...gates.keys()]).toEqual(['a', 'b']);
		expect(downloads.statusOf('c')).toBe('queued');

		gates.get('a')?.(audio());

		await vi.waitFor(() => expect(gates.has('c')).toBe(true));
		expect(downloads.statusOf('a')).toBe('done');
		expect(downloads.statusOf('b')).toBe('downloading');
	});

	it('marks a 404 as error and still runs the next queued track', async () => {
		const { downloads } = setup({
			fetch: vi.fn<typeof fetch>(async (url) =>
				trackIdOf(url) === 'a' ? new Response('not found', { status: 404 }) : audio(),
			),
		});

		downloads.enqueueTrack(track('a'));
		downloads.enqueueTrack(track('b'));
		downloads.enqueueTrack(track('c'));

		await vi.waitFor(() => expect(downloads.statusOf('c')).toBe('done'));
		expect(downloads.statusOf('a')).toBe('error');
		expect(downloads.statusOf('b')).toBe('done');
	});

	describe('retry', () => {
		const failures: [string, () => Promise<Response>][] = [
			['no response', () => Promise.reject(new TypeError('network'))],
			['a 429', async () => new Response('', { status: 429 })],
			['a 500', async () => new Response('', { status: 500 })],
		];

		for (const [name, failure] of failures) {
			it(`retries after ${name}, after 2 seconds, and ends done on success`, async () => {
				const fetchMock = vi
					.fn<typeof fetch>()
					.mockImplementationOnce(failure)
					.mockImplementation(async () => audio());
				const { deps, downloads } = setup({ fetch: fetchMock });

				downloads.enqueueTrack(track('a'));

				await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
				expect(fetchMock).toHaveBeenCalledTimes(2);
				expect(vi.mocked(deps.delay).mock.calls).toEqual([[2000]]);
				expect((await deps.store.getDownload('a'))?.status).toBe('done');
			});
		}

		it('retries a connection that drops mid-transfer, keeping none of the partial bytes', async () => {
			const dropping = () =>
				new Response(
					new ReadableStream<Uint8Array>({
						start(controller) {
							controller.enqueue(new Uint8Array(10));
							controller.error(new TypeError('network'));
						},
					}),
					{ headers: { 'Content-Length': '30' } },
				);
			const fetchMock = vi
				.fn<typeof fetch>()
				.mockImplementationOnce(async () => dropping())
				.mockImplementation(async () => audio());
			const { deps, downloads } = setup({ fetch: fetchMock });

			downloads.enqueueTrack(track('a'));

			await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
			expect(fetchMock).toHaveBeenCalledTimes(2);
			expect(vi.mocked(deps.delay).mock.calls).toEqual([[2000]]);
			expect((await deps.store.getDownload('a'))?.bytes).toBe(30);
			expect(await deps.blobs.usage()).toBe(30);
		});

		it('fails a storage failure at once, without a retry', async () => {
			const blobs = new MemoryBlobStore();
			const fetchInto = vi
				.spyOn(blobs, 'fetchInto')
				.mockRejectedValue(new FetchIntoError({ kind: 'storage' }));
			const { deps, downloads } = setup({ blobs });

			downloads.enqueueTrack(track('a'));

			await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('error'));
			expect(fetchInto).toHaveBeenCalledTimes(1);
			expect(deps.delay).not.toHaveBeenCalled();
			expect(await deps.store.getDownload('a')).toBeNull();
		});

		const classified: [string, FetchIntoError, boolean][] = [
			['a network failure', new FetchIntoError({ kind: 'network' }), true],
			['a 429', new FetchIntoError({ kind: 'http', status: 429 }), true],
			['a 503', new FetchIntoError({ kind: 'http', status: 503 }), true],
			['a 404', new FetchIntoError({ kind: 'http', status: 404 }), false],
			['a 403', new FetchIntoError({ kind: 'http', status: 403 }), false],
			['a storage failure', new FetchIntoError({ kind: 'storage' }), false],
		];

		for (const [name, rejection, retried] of classified) {
			it(`${retried ? 'retries' : 'does not retry'} a store rejecting with ${name}`, async () => {
				const fetch = vi.fn<typeof globalThis.fetch>(async () => audio());
				const blobs = new MemoryBlobStore(fetch);
				const fetchInto = vi
					.spyOn(blobs, 'fetchInto')
					.mockRejectedValueOnce(rejection)
					.mockImplementation(MemoryBlobStore.prototype.fetchInto);
				const { deps, downloads } = setup({ blobs, fetch });

				downloads.enqueueTrack(track('a'));

				await vi.waitFor(() => expect(downloads.statusOf('a')).toBe(retried ? 'done' : 'error'));
				expect(fetchInto).toHaveBeenCalledTimes(retried ? 2 : 1);
				expect(vi.mocked(deps.delay).mock.calls).toEqual(retried ? [[2000]] : []);
			});
		}

		it('does not retry a 404', async () => {
			const fetchMock = vi.fn<typeof fetch>(async () => new Response('', { status: 404 }));
			const { deps, downloads } = setup({ fetch: fetchMock });

			downloads.enqueueTrack(track('a'));

			await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('error'));
			expect(fetchMock).toHaveBeenCalledTimes(1);
			expect(deps.delay).not.toHaveBeenCalled();
		});

		it('ends error after the third retry, with no record and no bytes, and can start again', async () => {
			const fetchMock = vi.fn<typeof fetch>(async () => new Response('', { status: 503 }));
			const { deps, downloads } = setup({ fetch: fetchMock });

			downloads.enqueueTrack(track('a'));

			await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('error'));
			expect(fetchMock).toHaveBeenCalledTimes(4);
			expect(vi.mocked(deps.delay).mock.calls).toEqual([[2000], [4000], [8000]]);
			expect(await deps.store.getDownload('a')).toBeNull();
			expect(await deps.blobs.has('track:a')).toBe(false);

			fetchMock.mockImplementation(async () => audio());
			downloads.enqueueTrack(track('a'));
			await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
		});

		it('holds its slot while it waits to retry', async () => {
			const waits: (() => void)[] = [];
			const delay = vi.fn((_ms: number) => new Promise<void>((resolve) => waits.push(resolve)));
			let releaseB!: (response: Response) => void;
			const fetchMock = vi.fn<typeof fetch>((url) => {
				const id = trackIdOf(url);
				if (id === 'a') return Promise.resolve(new Response('', { status: 500 }));
				if (id === 'b') return new Promise((resolve) => (releaseB = resolve));
				return Promise.resolve(audio());
			});
			const { downloads } = setup({ fetch: fetchMock, delay });

			downloads.enqueueTrack(track('a'));
			downloads.enqueueTrack(track('b'));
			downloads.enqueueTrack(track('c'));

			await vi.waitFor(() => expect(waits).toHaveLength(1));
			await flush();
			// `a` waits to retry and `b` is running: both slots are taken.
			expect(downloads.statusOf('a')).toBe('downloading');
			expect(downloads.statusOf('c')).toBe('queued');

			releaseB(audio());
			await vi.waitFor(() => expect(downloads.statusOf('c')).toBe('done'));
			expect(downloads.statusOf('a')).toBe('downloading');
		});
	});

	describe('a single track', () => {
		const COVER = '/api/covers/blue.jpg';

		function onAlbum(id: string): TrackResponse {
			return { ...track(id), album: { id: 'x', title: 'Blue Train', coverUrl: COVER } };
		}

		it("stores its album's cover, once for two tracks of the album", async () => {
			const fetchMock = vi.fn<typeof fetch>(async (url) =>
				String(url) === COVER ? new Response('jpeg-bytes') : audio(),
			);
			const { deps, downloads } = setup({ fetch: fetchMock });

			downloads.enqueueTrack(onAlbum('a'));
			downloads.enqueueTrack(onAlbum('b'));

			await vi.waitFor(() => expect(downloads.statusOfAll(['a', 'b'])).toBe('done'));
			await vi.waitFor(async () => {
				expect(await (await deps.store.getCover('album:x'))?.text()).toBe('jpeg-bytes');
			});
			await flush();
			expect(fetchMock.mock.calls.filter(([url]) => String(url) === COVER)).toHaveLength(1);
		});

		it('still downloads when the cover cannot be fetched', async () => {
			for (const cover of [
				async () => new Response('gone', { status: 404 }),
				async () => Promise.reject(new TypeError('network')),
			]) {
				const { deps, downloads } = setup({
					fetch: vi.fn<typeof fetch>(async (url) => (String(url) === COVER ? cover() : audio())),
				});

				downloads.enqueueTrack(onAlbum('a'));

				await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
				await flush();
				expect(await deps.store.getCover('album:x')).toBeNull();
				expect((await deps.store.getDownload('a'))?.status).toBe('done');
			}
		});

		it('drops its cover when removed, unless another track of the album still uses it', async () => {
			const fetchMock = vi.fn<typeof fetch>(async (url) =>
				String(url) === COVER ? new Response('jpeg-bytes') : audio(),
			);
			const { deps, downloads } = setup({ fetch: fetchMock });
			downloads.enqueueTrack(onAlbum('a'));
			downloads.enqueueTrack(onAlbum('b'));
			await vi.waitFor(async () => {
				expect(downloads.statusOfAll(['a', 'b'])).toBe('done');
				expect(await deps.store.getCover('album:x')).not.toBeNull();
			});

			await downloads.remove('a');
			expect(await deps.store.getCover('album:x')).not.toBeNull();

			await downloads.remove('b');
			expect(await deps.store.getCover('album:x')).toBeNull();
		});

		for (const [name, undo] of [
			['removed', (downloads: Downloads) => downloads.remove('a')],
			['cleared', (downloads: Downloads) => downloads.clearAll()],
		] as const) {
			it(`does not store its cover once the track was ${name} while the cover was on the way`, async () => {
				let releaseCover!: (response: Response) => void;
				const fetchMock = vi.fn<typeof fetch>((url) =>
					String(url) === COVER
						? new Promise<Response>((resolve) => (releaseCover = resolve))
						: Promise.resolve(audio()),
				);
				const { deps, downloads } = setup({ fetch: fetchMock });
				downloads.enqueueTrack(onAlbum('a'));
				await vi.waitFor(() => expect(releaseCover).toBeDefined());

				await undo(downloads);
				releaseCover(new Response('jpeg-bytes'));
				await flush();
				await flush();

				expect(await deps.store.getCover('album:x')).toBeNull();
			});
		}

		it('fetches no cover for a track that failed', async () => {
			const fetchMock = vi.fn<typeof fetch>(async (url) =>
				String(url) === COVER ? new Response('jpeg-bytes') : new Response('', { status: 404 }),
			);
			const { deps, downloads } = setup({ fetch: fetchMock });

			downloads.enqueueTrack(onAlbum('a'));

			await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('error'));
			await flush();
			expect(await deps.store.getCover('album:x')).toBeNull();
		});
	});

	describe('enqueueAlbum', () => {
		const COVER = '/api/covers/album.jpg';

		/** Serves audio for tracks and a small image for the cover. */
		function serving(cover: () => Promise<Response> = async () => new Response('jpeg-bytes')) {
			return vi.fn<typeof fetch>(async (url) => (String(url) === COVER ? cover() : audio()));
		}

		function trackFetches(fetchMock: ReturnType<typeof serving>): string[] {
			return fetchMock.mock.calls.map(([url]) => trackIdOf(url)).filter(Boolean);
		}

		it('writes a group with every member id, in order, and stores the cover', async () => {
			const { deps, downloads } = setup({ fetch: serving() });

			downloads.enqueueAlbum('x', 'Blue Train', [track('c'), track('a'), track('b')], COVER);

			await vi.waitFor(async () => {
				expect((await deps.store.getGroup('album:x'))?.coverKey).toBeTruthy();
			});
			const group = await deps.store.getGroup('album:x');
			expect(group).toMatchObject({ name: 'Blue Train', trackIds: ['c', 'a', 'b'] });
			const cover = await deps.store.getCover(group?.coverKey ?? '');
			expect(await cover?.text()).toBe('jpeg-bytes');
		});

		it('ends every track done, each record naming the group', async () => {
			const { deps, downloads } = setup({ fetch: serving() });

			downloads.enqueueAlbum('x', 'Blue Train', [track('a'), track('b'), track('c')], null);

			await vi.waitFor(() => expect(downloads.statusOfAll(['a', 'b', 'c'])).toBe('done'));
			expect((await deps.store.getDownload('b'))?.groupId).toBe('album:x');
		});

		it('keeps an album with no cover, with no cover fetch', async () => {
			const fetchMock = serving();
			const { deps, downloads } = setup({ fetch: fetchMock });

			downloads.enqueueAlbum('x', 'Blue Train', [track('a')], null);

			await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
			await vi.waitFor(async () => {
				expect((await deps.store.getGroup('album:x'))?.coverKey).toBeNull();
			});
			expect(fetchMock).toHaveBeenCalledTimes(1);
		});

		it('still downloads the album when its cover cannot be fetched', async () => {
			for (const cover of [
				async () => new Response('gone', { status: 404 }),
				async () => Promise.reject(new TypeError('network')),
			]) {
				const { deps, downloads } = setup({ fetch: serving(cover) });

				downloads.enqueueAlbum('x', 'Blue Train', [track('a')], COVER);

				await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
				await vi.waitFor(async () => {
					expect(await deps.store.getGroup('album:x')).toMatchObject({
						trackIds: ['a'],
						coverKey: null,
					});
				});
			}
		});

		it('records the group without waiting for the cover', async () => {
			const { deps, downloads } = setup({ fetch: serving(() => new Promise(() => {})) });

			downloads.enqueueAlbum('x', 'Blue Train', [track('a')], COVER);

			await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
			await vi.waitFor(async () => {
				expect(await deps.store.getGroup('album:x')).toMatchObject({
					trackIds: ['a'],
					coverKey: null,
				});
			});
		});

		it('does not fetch a track that is already done', async () => {
			const fetchMock = serving();
			const { deps, downloads } = setup({ fetch: fetchMock });
			downloads.enqueueTrack(track('a'));
			await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));

			downloads.enqueueAlbum('x', 'Blue Train', [track('a'), track('b')], null);

			await vi.waitFor(() => expect(downloads.statusOf('b')).toBe('done'));
			expect(trackFetches(fetchMock)).toEqual(['a', 'b']);
			// Already on the device, and still a member of the album.
			await vi.waitFor(async () => {
				expect((await deps.store.getGroup('album:x'))?.trackIds).toEqual(['a', 'b']);
			});
		});

		it('keeps the stored cover when the album is enqueued again', async () => {
			const cover = vi
				.fn<() => Promise<Response>>()
				.mockResolvedValueOnce(new Response('jpeg-bytes'))
				.mockRejectedValue(new TypeError('network'));
			const { deps, downloads } = setup({ fetch: serving(cover) });
			downloads.enqueueAlbum('x', 'Blue Train', [track('a')], COVER);
			await vi.waitFor(async () => {
				expect((await deps.store.getGroup('album:x'))?.coverKey).toBeTruthy();
			});

			// Enqueued again to retry a failed track, say, with the server gone.
			downloads.enqueueAlbum('x', 'Blue Train', [track('a'), track('b')], COVER);

			await vi.waitFor(async () => {
				expect((await deps.store.getGroup('album:x'))?.trackIds).toEqual(['a', 'b']);
			});
			const group = await deps.store.getGroup('album:x');
			expect(await (await deps.store.getCover(group?.coverKey ?? ''))?.text()).toBe('jpeg-bytes');
			expect(cover).toHaveBeenCalledTimes(1);
		});

		it('fetches nothing, the cover included, until persistence has been asked', async () => {
			let grant = (_: boolean) => {};
			const fetchMock = serving();
			const requestPersistence = vi.fn(() => new Promise<boolean>((resolve) => (grant = resolve)));
			const { downloads } = setup({ fetch: fetchMock, requestPersistence });

			downloads.enqueueAlbum('x', 'Blue Train', [track('a')], COVER);
			await vi.waitFor(() => expect(requestPersistence).toHaveBeenCalled());
			await flush();

			expect(fetchMock).not.toHaveBeenCalled();

			grant(true);
			await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith(COVER));
			expect(requestPersistence).toHaveBeenCalledTimes(1);
		});
	});

	describe('Wi-Fi only', () => {
		it('fetches nothing on a cellular network, and shows the tracks waiting', async () => {
			const network = fakeNetwork('cellular');
			const { deps, downloads } = setup({ network });

			downloads.enqueueTrack(track('a'));
			downloads.enqueueTrack(track('b'));
			await flush();
			await flush();

			expect(deps.fetch).not.toHaveBeenCalled();
			expect(downloads.statusOf('a')).toBe('queued');
			expect(downloads.isWaitingForWifi('a')).toBe(true);
			expect(downloads.isWaitingForWifi('b')).toBe(true);
			expect(downloads.waitingForWifi).toBe(true);
		});

		it('does not show a track waiting on Wi-Fi', () => {
			const { downloads } = setup({ network: fakeNetwork('wifi') });

			downloads.enqueueTrack(track('a'));

			expect(downloads.isWaitingForWifi('a')).toBe(false);
			expect(downloads.waitingForWifi).toBe(false);
		});

		it('starts the waiting tracks in queue order on joining Wi-Fi', async () => {
			const network = fakeNetwork('cellular');
			const { deps, downloads } = setup({ network });
			downloads.enqueueTrack(track('a'));
			downloads.enqueueTrack(track('b'));
			downloads.enqueueTrack(track('c'));
			await flush();

			network.set('wifi');

			await vi.waitFor(() => expect(downloads.statusOfAll(['a', 'b', 'c'])).toBe('done'));
			expect(vi.mocked(deps.fetch).mock.calls.map(([url]) => trackIdOf(url))).toEqual([
				'a',
				'b',
				'c',
			]);
			expect(downloads.waitingForWifi).toBe(false);
		});

		it('starts the waiting tracks in queue order when the setting is turned off, and keeps it', async () => {
			const wifiOnly = wifiOnlySetting(true);
			const { deps, downloads } = setup({ network: fakeNetwork('cellular'), wifiOnly });
			downloads.enqueueTrack(track('a'));
			downloads.enqueueTrack(track('b'));
			downloads.enqueueTrack(track('c'));
			await flush();
			expect(downloads.wifiOnly).toBe(true);

			await downloads.setWifiOnly(false);

			await vi.waitFor(() => expect(downloads.statusOfAll(['a', 'b', 'c'])).toBe('done'));
			expect(vi.mocked(deps.fetch).mock.calls.map(([url]) => trackIdOf(url))).toEqual([
				'a',
				'b',
				'c',
			]);
			expect(downloads.wifiOnly).toBe(false);
			expect(wifiOnly.set).toHaveBeenCalledWith(false);
		});

		it('aborts a track on losing Wi-Fi and requeues it, with nothing stored and no retry used', async () => {
			const network = fakeNetwork('wifi');
			const held = heldAudio(30);
			const fetchMock = vi
				.fn<typeof fetch>()
				.mockImplementationOnce(async () => held.response)
				.mockImplementation(async () => audio());
			const { deps, downloads } = setup({ network, fetch: fetchMock });
			downloads.enqueueTrack(track('a'));
			await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
			held.write(10);
			await vi.waitFor(() => expect(downloads.progress['a']).toBeGreaterThan(0));

			network.set('cellular');

			await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('queued'));
			expect(downloads.isWaitingForWifi('a')).toBe(true);
			await flush();
			expect(await deps.store.getDownload('a')).toBeNull();
			expect(await deps.blobs.usage()).toBe(0);
			expect(fetchMock).toHaveBeenCalledTimes(1);

			network.set('wifi');

			await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
			expect(fetchMock).toHaveBeenCalledTimes(2);
			expect(deps.delay).not.toHaveBeenCalled();
			expect((await deps.store.getDownload('a'))?.bytes).toBe(30);
		});

		it('puts aborted tracks back at the front of the queue, in their order', async () => {
			const network = fakeNetwork('wifi');
			const held = { a: heldAudio(10), b: heldAudio(10) };
			const fetchMock = vi
				.fn<typeof fetch>()
				.mockImplementationOnce(async () => held.a.response)
				.mockImplementationOnce(async () => held.b.response)
				.mockImplementation(async () => audio());
			const { downloads } = setup({ network, fetch: fetchMock });
			downloads.enqueueTrack(track('a'));
			downloads.enqueueTrack(track('b'));
			downloads.enqueueTrack(track('c'));
			await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

			network.set('cellular');
			await vi.waitFor(() => expect(downloads.statusOfAll(['a', 'b'])).toBe('downloading'));
			await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('queued'));
			await vi.waitFor(() => expect(downloads.statusOf('b')).toBe('queued'));
			network.set('wifi');

			await vi.waitFor(() => expect(downloads.statusOfAll(['a', 'b', 'c'])).toBe('done'));
			expect(fetchMock.mock.calls.map(([url]) => trackIdOf(url))).toEqual([
				'a',
				'b',
				'a',
				'b',
				'c',
			]);
		});

		it('requeues a track waiting to retry, which then has every retry again', async () => {
			const network = fakeNetwork('wifi');
			const waits: (() => void)[] = [];
			// The first wait hangs until the network changes; later ones pass at once.
			const delay = vi
				.fn((_ms: number) => Promise.resolve())
				.mockImplementationOnce(() => new Promise<void>((resolve) => waits.push(resolve)));
			const fetchMock = vi.fn<typeof fetch>(async () => new Response('', { status: 503 }));
			const { deps, downloads } = setup({ network, fetch: fetchMock, delay });
			downloads.enqueueTrack(track('a'));
			await vi.waitFor(() => expect(waits).toHaveLength(1));

			network.set('cellular');
			await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('queued'));
			network.set('wifi');

			await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('error'));
			// One try before the network changed, then a fresh start: a try and three retries.
			expect(fetchMock).toHaveBeenCalledTimes(5);
			expect(vi.mocked(deps.delay).mock.calls).toEqual([[2000], [2000], [4000], [8000]]);
			expect(await deps.store.getDownload('a')).toBeNull();
		});

		it('holds downloads until the device first says which network it is on', async () => {
			const network = fakeNetwork(null);
			const { deps, downloads } = setup({ network });

			downloads.enqueueTrack(track('a'));
			await flush();
			await flush();
			expect(deps.fetch).not.toHaveBeenCalled();
			expect(downloads.statusOf('a')).toBe('queued');

			network.set('cellular');
			await flush();
			expect(deps.fetch).not.toHaveBeenCalled();
			expect(downloads.isWaitingForWifi('a')).toBe(true);

			network.set('wifi');
			await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
		});

		it('does not hold downloads back on an unknown network', async () => {
			const { downloads } = setup({ network: fakeNetwork('unknown') });

			downloads.enqueueTrack(track('a'));

			await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
			expect(downloads.isWaitingForWifi('a')).toBe(false);
		});

		it('downloads on cellular with the setting off', async () => {
			const { downloads } = setup({
				network: fakeNetwork('cellular'),
				wifiOnly: wifiOnlySetting(false),
			});

			downloads.enqueueTrack(track('a'));

			await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
			expect(downloads.waitingForWifi).toBe(false);
		});

		it('still cancels a track for good when its group is removed while it waits', async () => {
			const { deps, downloads } = setup({ network: fakeNetwork('cellular') });
			downloads.enqueueAlbum('1', 'Blue', [track('a')], null);
			await vi.waitFor(async () => expect(await deps.store.getGroup('album:1')).not.toBeNull());

			await downloads.removeGroup('album:1');

			expect(downloads.statusOf('a')).toBeNull();
			expect(downloads.waitingForWifi).toBe(false);
		});
	});

	describe('statusOfAll', () => {
		it('reads nothing downloaded as null, as it does for no tracks at all', () => {
			const { downloads } = setup();

			expect(downloads.statusOfAll(['a', 'b'])).toBeNull();
			expect(downloads.statusOfAll([])).toBeNull();
		});

		it('reads every track done as done, and any left over as null', async () => {
			const { downloads } = setup();
			downloads.enqueueTrack(track('a'));
			await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));

			expect(downloads.statusOfAll(['a'])).toBe('done');
			// Partly downloaded: the rest can still be started.
			expect(downloads.statusOfAll(['a', 'b'])).toBeNull();
		});

		it('reads downloading while any track is still running, over a failure', async () => {
			let release = (_: Response) => {};
			const { downloads } = setup({
				fetch: vi.fn<typeof fetch>((url) =>
					trackIdOf(url) === 'a'
						? Promise.resolve(new Response('not found', { status: 404 }))
						: new Promise((resolve) => (release = resolve)),
				),
			});
			downloads.enqueueTrack(track('a'));
			downloads.enqueueTrack(track('b'));

			await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('error'));
			expect(downloads.statusOfAll(['a', 'b'])).toBe('downloading');

			release(audio());
			await vi.waitFor(() => expect(downloads.statusOf('b')).toBe('done'));
			expect(downloads.statusOfAll(['a', 'b'])).toBe('error');
		});
	});
});

describe('Downloads, as the Downloads page reads it', () => {
	it('has no progress for tracks that are not running', () => {
		const { downloads } = setup();

		expect(downloads.progressOfAll(['a', 'b'])).toBeNull();
		expect(downloads.progressOfAll([])).toBeNull();
	});

	it('adds running progress up across a group, counting finished tracks whole', async () => {
		const held = heldAudio(100);
		const { downloads } = setup({
			fetch: vi.fn<typeof fetch>(async (url) => (trackIdOf(url) === 'b' ? held.response : audio())),
		});

		downloads.enqueueAlbum('1', 'Blue', [track('a'), track('b'), track('c'), track('d')], null);
		await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
		await vi.waitFor(() => expect(downloads.statusOf('c')).toBe('done'));
		await vi.waitFor(() => expect(downloads.statusOf('d')).toBe('done'));
		held.write(50);
		await vi.waitFor(() => expect(downloads.progress['b']).toBe(0.5));

		// Three finished, one at half: 3.5 of 4.
		expect(downloads.progressOfAll(['a', 'b', 'c', 'd'])).toBe(0.875);

		held.finish();
		await vi.waitFor(() => expect(downloads.statusOf('b')).toBe('done'));
		expect(downloads.progressOfAll(['a', 'b', 'c', 'd'])).toBeNull();
	});

	it('lists the tracks that are queued or running, and drops them as they finish', async () => {
		const held = [heldAudio(10), heldAudio(10), heldAudio(10)];
		const responses = held.map(({ response }) => response);
		const { downloads } = setup({
			fetch: vi.fn<typeof fetch>(async () => responses.shift() ?? audio()),
		});

		downloads.enqueueTrack(track('a'));
		downloads.enqueueTrack(track('b'));
		downloads.enqueueTrack(track('c'));
		expect(downloads.activeIds).toEqual(['a', 'b', 'c']);

		await vi.waitFor(() => expect(responses).toHaveLength(1));
		held[0].finish();
		await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
		expect(downloads.activeIds).toEqual(['b', 'c']);
	});

	it('announces a change once a finished track is readable from the store', async () => {
		const { deps, downloads } = setup();
		const before = downloads.changes;

		downloads.enqueueTrack(track('a'));
		await vi.waitFor(() => expect(downloads.changes).toBeGreaterThan(before));

		expect((await deps.store.getDownload('a'))?.status).toBe('done');
	});

	it('announces a change once a new group is readable from the store', async () => {
		const held = heldAudio(10);
		const { deps, downloads } = setup({
			fetch: vi.fn<typeof fetch>(async () => held.response),
		});
		const before = downloads.changes;

		downloads.enqueueAlbum('1', 'Blue', [track('a')], null);
		await vi.waitFor(() => expect(downloads.changes).toBeGreaterThan(before));

		expect(await deps.store.getGroup('album:1')).not.toBeNull();
	});

	it('announces a change once a removed track has left the store', async () => {
		const { deps, downloads } = setup();
		downloads.enqueueTrack(track('a'));
		await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
		const before = downloads.changes;

		await downloads.remove('a');

		expect(downloads.changes).toBeGreaterThan(before);
		expect(await deps.store.getDownload('a')).toBeNull();
	});

	it('leaves a group partial when one of its tracks is removed', async () => {
		const { deps, downloads } = setup();
		downloads.enqueueAlbum('1', 'Blue', [track('a'), track('b')], null);
		await vi.waitFor(() => expect(downloads.statusOfAll(['a', 'b'])).toBe('done'));

		await downloads.remove('a');

		const { groups, singles } = await readLibrary(deps.store, deps.blobs);
		expect(groups[0]).toMatchObject({ onDevice: 1, total: 2 });
		expect(singles.trackIds).toEqual([]);
	});
});

describe('removeGroup', () => {
	it('deletes a track only this group wanted, record and bytes, then the group', async () => {
		const { deps, downloads } = setup();
		downloads.enqueueAlbum('1', 'Blue', [track('a'), track('b')], null);
		await vi.waitFor(() => expect(downloads.statusOfAll(['a', 'b'])).toBe('done'));

		await downloads.removeGroup('album:1');

		expect(await deps.store.getDownload('a')).toBeNull();
		expect(await deps.blobs.has('track:a')).toBe(false);
		expect(await deps.blobs.has('track:b')).toBe(false);
		expect(await deps.store.getGroup('album:1')).toBeNull();
		expect(downloads.statusOf('a')).toBeNull();
	});

	it('keeps a track another group lists', async () => {
		const { deps, downloads } = setup();
		downloads.enqueueAlbum('1', 'Blue', [track('a'), track('b')], null);
		await vi.waitFor(() => expect(downloads.statusOfAll(['a', 'b'])).toBe('done'));
		await deps.store.putGroup({ id: 'playlist:p', name: 'Mix', trackIds: ['b'], coverKey: null });

		await downloads.removeGroup('album:1');

		expect(await deps.store.getDownload('a')).toBeNull();
		expect((await deps.store.getDownload('b'))?.status).toBe('done');
		expect(await deps.blobs.has('track:b')).toBe(true);
		const { groups } = await readLibrary(deps.store, deps.blobs);
		expect(groups).toMatchObject([{ id: 'playlist:p', onDevice: 1, total: 1 }]);
	});

	it('keeps a track downloaded on its own, which shows as a Single afterwards', async () => {
		const { deps, downloads } = setup();
		downloads.enqueueTrack(track('a'));
		await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
		downloads.enqueueAlbum('1', 'Blue', [track('a'), track('b')], null);
		await vi.waitFor(() => expect(downloads.statusOfAll(['a', 'b'])).toBe('done'));

		await downloads.removeGroup('album:1');

		expect(await deps.blobs.has('track:a')).toBe(true);
		expect(downloads.statusOf('a')).toBe('done');
		const { groups, singles } = await readLibrary(deps.store, deps.blobs);
		expect(groups).toEqual([]);
		expect(singles.trackIds).toEqual(['a']);
	});

	describe('its cover', () => {
		const COVER = '/api/covers/blue.jpg';
		const serving = () =>
			vi.fn<typeof fetch>(async (url) =>
				String(url) === COVER ? new Response('jpeg-bytes') : audio(),
			);

		function onAlbum(id: string): TrackResponse {
			return { ...track(id), album: { id: '1', title: 'Blue', coverUrl: COVER } };
		}

		async function downloadAlbum(downloads: Downloads, deps: DownloadDeps) {
			downloads.enqueueAlbum('1', 'Blue', [onAlbum('a'), onAlbum('b')], COVER);
			await vi.waitFor(async () => {
				expect(downloads.statusOfAll(['a', 'b'])).toBe('done');
				expect((await deps.store.getGroup('album:1'))?.coverKey).toBe('album:1');
			});
		}

		it('goes when nothing else uses it', async () => {
			const { deps, downloads } = setup({ fetch: serving() });
			await downloadAlbum(downloads, deps);

			await downloads.removeGroup('album:1');

			expect(await deps.store.getCover('album:1')).toBeNull();
		});

		it('stays while a remaining track of its album uses it', async () => {
			const { deps, downloads } = setup({ fetch: serving() });
			downloads.enqueueTrack(onAlbum('a'));
			await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));
			await downloadAlbum(downloads, deps);

			await downloads.removeGroup('album:1');

			expect(await deps.store.getCover('album:1')).not.toBeNull();
		});

		it('goes for every album a removed track was on, not just the group cover', async () => {
			const fetchMock = vi.fn<typeof fetch>(async (url) =>
				String(url).startsWith('/api/covers/') ? new Response('jpeg-bytes') : audio(),
			);
			const { deps, downloads } = setup({ fetch: fetchMock });
			const on = (id: string, album: string): TrackResponse => ({
				...track(id),
				album: { id: album, title: album, coverUrl: `/api/covers/${album}.jpg` },
			});
			await downloads.downloadPlaylist('p', 'Mix', [on('a', '1'), on('b', '2')]);
			await vi.waitFor(async () => {
				expect(downloads.statusOfAll(['a', 'b'])).toBe('done');
				expect((await deps.store.getGroup('playlist:p'))?.coverKey).toBe('album:1');
				expect(await deps.store.getCover('album:2')).not.toBeNull();
			});

			await downloads.removeGroup('playlist:p');

			expect(await deps.store.getCover('album:1')).toBeNull();
			expect(await deps.store.getCover('album:2')).toBeNull();
		});

		it('goes when its tracks stored it though the group never named it', async () => {
			const { deps, downloads } = setup({ fetch: serving() });
			downloads.enqueueAlbum('1', 'Blue', [onAlbum('a')], null);
			await vi.waitFor(async () => {
				expect(downloads.statusOf('a')).toBe('done');
				expect(await deps.store.getCover('album:1')).not.toBeNull();
			});
			expect((await deps.store.getGroup('album:1'))?.coverKey).toBeNull();

			await downloads.removeGroup('album:1');

			expect(await deps.store.getCover('album:1')).toBeNull();
		});

		it('stays while another group uses it', async () => {
			const { deps, downloads } = setup({ fetch: serving() });
			await downloadAlbum(downloads, deps);
			await deps.store.putGroup({
				id: 'playlist:p',
				name: 'Mix',
				trackIds: [],
				coverKey: 'album:1',
			});

			await downloads.removeGroup('album:1');

			expect(await deps.store.getCover('album:1')).not.toBeNull();
		});
	});

	describe('while it downloads', () => {
		it('cancels its running and queued tracks, and no record appears afterwards', async () => {
			const held = heldAudio(20);
			const fetchMock = vi.fn<typeof fetch>(async (url) =>
				trackIdOf(url) === 'a' ? held.response : new Promise<Response>(() => {}),
			);
			const { deps, downloads } = setup({ fetch: fetchMock });
			downloads.enqueueAlbum('1', 'Blue', [track('a'), track('b'), track('c')], null);
			await vi.waitFor(async () => expect(await deps.store.getGroup('album:1')).not.toBeNull());
			held.write(10);
			await vi.waitFor(() => expect(downloads.progress['a']).toBe(0.5));

			await downloads.removeGroup('album:1');
			await flush();

			expect(downloads.activeIds).toEqual([]);
			expect(downloads.statusOfAll(['a', 'b', 'c'])).toBeNull();
			expect(await deps.store.listDownloads()).toEqual([]);
			expect(await deps.blobs.usage()).toBe(0);
			expect(await deps.store.getGroup('album:1')).toBeNull();
			expect(fetchMock.mock.calls.map(([url]) => trackIdOf(url))).not.toContain('c');
		});

		it('cancels a track waiting to retry, which fetches no more', async () => {
			const waits: (() => void)[] = [];
			const delay = vi.fn((_ms: number) => new Promise<void>((resolve) => waits.push(resolve)));
			const fetchMock = vi.fn<typeof fetch>(async () => new Response('', { status: 503 }));
			const { deps, downloads } = setup({ fetch: fetchMock, delay });
			downloads.enqueueAlbum('1', 'Blue', [track('a')], null);
			await vi.waitFor(() => expect(waits).toHaveLength(1));
			await vi.waitFor(async () => expect(await deps.store.getGroup('album:1')).not.toBeNull());

			await downloads.removeGroup('album:1');
			waits[0]();
			await flush();

			expect(fetchMock).toHaveBeenCalledTimes(1);
			expect(downloads.statusOf('a')).toBeNull();
			expect(await deps.store.getDownload('a')).toBeNull();
		});

		it('does not bring the group back when its record is written afterwards', async () => {
			const store = new MemoryOfflineStore();
			let releasePut!: () => void;
			vi.spyOn(store, 'putGroup').mockImplementationOnce(async (group) => {
				await new Promise<void>((resolve) => (releasePut = resolve));
				return MemoryOfflineStore.prototype.putGroup.call(store, group);
			});
			const { deps, downloads } = setup({ store });
			downloads.enqueueAlbum('1', 'Blue', [track('a')], null);
			await vi.waitFor(() => expect(releasePut).toBeDefined());

			const removal = downloads.removeGroup('album:1');
			await flush();
			releasePut();
			await removal;
			await flush();

			expect(await deps.store.getGroup('album:1')).toBeNull();
			expect(await deps.store.getDownload('a')).toBeNull();
		});

		it('does not bring the group back when its cover lands afterwards', async () => {
			const COVER = '/api/covers/blue.jpg';
			let releaseCover!: (response: Response) => void;
			const fetchMock = vi.fn<typeof fetch>((url) =>
				String(url) === COVER
					? new Promise<Response>((resolve) => (releaseCover = resolve))
					: Promise.resolve(audio()),
			);
			const { deps, downloads } = setup({ fetch: fetchMock });
			downloads.enqueueAlbum('1', 'Blue', [track('a')], COVER);
			await vi.waitFor(() => expect(releaseCover).toBeDefined());

			await downloads.removeGroup('album:1');
			releaseCover(new Response('jpeg-bytes'));
			await flush();
			await flush();

			expect(await deps.store.getGroup('album:1')).toBeNull();
			expect(await deps.store.getCover('album:1')).toBeNull();
		});
	});

	it('can be run again after a delete fails, leaving no bytes without a record', async () => {
		const { deps, downloads } = setup();
		const { blobs } = deps;
		downloads.enqueueAlbum('1', 'Blue', [track('a'), track('b')], null);
		await vi.waitFor(() => expect(downloads.statusOfAll(['a', 'b'])).toBe('done'));
		vi.spyOn(blobs, 'delete').mockRejectedValueOnce(new Error('locked'));

		await expect(downloads.removeGroup('album:1')).rejects.toThrow('locked');

		// Every byte still stored has its record, and the group is still there to retry.
		for (const id of ['a', 'b']) {
			const stored = await blobs.has(`track:${id}`);
			expect((await deps.store.getDownload(id)) !== null).toBe(stored);
		}
		expect(await deps.store.getGroup('album:1')).not.toBeNull();

		await downloads.removeGroup('album:1');

		expect(await blobs.usage()).toBe(0);
		expect(await deps.store.listDownloads()).toEqual([]);
		expect(await deps.store.getGroup('album:1')).toBeNull();
	});
});

describe('clearAll', () => {
	it('removes stored bytes that have no record, with every record, group and cover', async () => {
		const COVER = '/api/covers/blue.jpg';
		const fetchMock = vi.fn<typeof fetch>(async (url) =>
			String(url) === COVER ? new Response('jpeg-bytes') : audio(),
		);
		const { deps, downloads } = setup({ fetch: fetchMock });
		downloads.enqueueAlbum('1', 'Blue', [track('a')], COVER);
		downloads.enqueueTrack(track('b'));
		await vi.waitFor(async () => {
			expect(downloads.statusOfAll(['a', 'b'])).toBe('done');
			expect(await deps.store.getCover('album:1')).not.toBeNull();
		});
		// A stub a killed download left behind: bytes, and no record to find them by.
		await deps.blobs.fetchInto(
			'track:killed',
			'/api/tracks/killed/download',
			new AbortController().signal,
			() => {},
		);

		await downloads.clearAll();

		expect(await deps.blobs.usage()).toBe(0);
		expect(await deps.blobs.has('track:killed')).toBe(false);
		expect(await deps.store.listDownloads()).toEqual([]);
		expect(await deps.store.listGroups()).toEqual([]);
		expect(await deps.store.getCover('album:1')).toBeNull();
		expect(downloads.statusOfAll(['a', 'b'])).toBeNull();
	});

	it('cancels running and queued downloads, and no record or bytes appear afterwards', async () => {
		const held = heldAudio(20);
		const fetchMock = vi.fn<typeof fetch>(async (url) =>
			trackIdOf(url) === 'a' ? held.response : new Promise<Response>(() => {}),
		);
		const { deps, downloads } = setup({ fetch: fetchMock });
		downloads.enqueueAlbum('1', 'Blue', [track('a'), track('b')], null);
		downloads.enqueueTrack(track('c'));
		held.write(10);
		await vi.waitFor(() => expect(downloads.progress['a']).toBe(0.5));

		await downloads.clearAll();
		// Were it still running, its bytes would land now and free a slot for 'c'.
		// Cancelled, its body is closed, and writing to it throws.
		try {
			held.write(10);
			held.finish();
		} catch {
			// Closed: nothing to write to.
		}
		await flush();
		await flush();

		expect(downloads.activeIds).toEqual([]);
		expect(downloads.statusOfAll(['a', 'b', 'c'])).toBeNull();
		expect(await deps.store.listDownloads()).toEqual([]);
		expect(await deps.store.listGroups()).toEqual([]);
		expect(await deps.blobs.usage()).toBe(0);
		expect(fetchMock.mock.calls.map(([url]) => trackIdOf(url))).not.toContain('c');
	});
});

describe('resumeGroup', () => {
	/** A JSON response; `bigint` play counts go over the wire as numbers. */
	function json(body: unknown, status = 200): Response {
		const text = JSON.stringify(body, (_, v) => (typeof v === 'bigint' ? Number(v) : v));
		return new Response(text, { status, headers: { 'Content-Type': 'application/json' } });
	}

	/** Answers the album's track list with `listing`, and audio for every track except `failing`. */
	function server(listing: () => Response | Promise<Response>, failing: string[] = []) {
		return vi.fn<typeof fetch>(async (url) => {
			if (String(url).endsWith('/api/albums/1/tracks')) return listing();
			return failing.includes(trackIdOf(url)) ? new Response(null, { status: 404 }) : audio();
		});
	}

	function trackFetches(fetchMock: ReturnType<typeof server>): string[] {
		return fetchMock.mock.calls.map(([url]) => trackIdOf(url)).filter(Boolean);
	}

	/** An album group with `ids` listed, every one on the device except `missing`. */
	async function partial(
		ids: string[],
		missing: string[],
		listing: () => Response | Promise<Response>,
	) {
		const fetchMock = server(listing, missing);
		const { deps, downloads } = setup({ fetch: fetchMock });
		downloads.enqueueAlbum('1', 'Blue', ids.map(track), null);
		await vi.waitFor(() => expect(downloads.activeIds).toEqual([]));
		fetchMock.mockClear();
		return { deps, downloads, fetchMock };
	}

	it('fetches only the missing tracks, takes on new ones, and saves the new trackIds', async () => {
		let listing = ['a', 'b'];
		const { deps, downloads, fetchMock } = await partial(listing, ['b'], () =>
			json(listing.map(track)),
		);
		listing = ['a', 'b', 'c'];
		fetchMock.mockImplementation(server(() => json(listing.map(track))));

		expect(await downloads.resumeGroup('album:1')).toBe('resumed');

		await vi.waitFor(() => expect(downloads.statusOfAll(['a', 'b', 'c'])).toBe('done'));
		expect(trackFetches(fetchMock).sort()).toEqual(['b', 'c']);
		expect((await deps.store.getGroup('album:1'))?.trackIds).toEqual(['a', 'b', 'c']);
		const { groups } = await readLibrary(deps.store, deps.blobs);
		expect(groups).toMatchObject([{ id: 'album:1', name: 'Blue', onDevice: 3, total: 3 }]);
	});

	it('removes a track that left, unless another group lists it or it was downloaded on its own', async () => {
		const fetchMock = server(() => json([track('a')]));
		const { deps, downloads } = setup({ fetch: fetchMock });
		downloads.enqueueTrack(track('d'));
		await vi.waitFor(() => expect(downloads.statusOf('d')).toBe('done'));
		downloads.enqueueAlbum('1', 'Blue', ['a', 'b', 'c', 'd'].map(track), null);
		await vi.waitFor(() => expect(downloads.statusOfAll(['a', 'b', 'c', 'd'])).toBe('done'));
		await deps.store.putGroup({ id: 'playlist:p', name: 'Mix', trackIds: ['c'], coverKey: null });

		expect(await downloads.resumeGroup('album:1')).toBe('resumed');

		expect((await deps.store.getGroup('album:1'))?.trackIds).toEqual(['a']);
		expect(await deps.store.getDownload('b')).toBeNull();
		expect(await deps.blobs.has('track:b')).toBe(false);
		expect(downloads.statusOf('b')).toBeNull();
		expect(await deps.blobs.has('track:c')).toBe(true);
		expect(await deps.blobs.has('track:d')).toBe(true);
		const { singles } = await readLibrary(deps.store, deps.blobs);
		expect(singles.trackIds).toEqual(['d']);
	});

	it('fetches the missing tracks with the profile set now, keeping the ones already there', async () => {
		let profile: TranscodeProfile = 'original';
		const fetchMock = server(() => json(['a', 'b'].map(track)), ['b']);
		const { deps, downloads } = setup({
			fetch: fetchMock,
			downloadProfile: async () => profile,
		});
		downloads.enqueueAlbum('1', 'Blue', ['a', 'b'].map(track), null);
		await vi.waitFor(() => expect(downloads.activeIds).toEqual([]));
		fetchMock.mockImplementation(server(() => json(['a', 'b'].map(track))));
		fetchMock.mockClear();

		profile = 'mp3-320';
		expect(await downloads.resumeGroup('album:1')).toBe('resumed');

		await vi.waitFor(() => expect(downloads.statusOfAll(['a', 'b'])).toBe('done'));
		const downloadUrls = fetchMock.mock.calls.map(([url]) => String(url)).filter(trackIdOf);
		expect(downloadUrls).toEqual(['/api/tracks/b/download?profile=mp3-320']);
		expect((await deps.store.getDownload('a'))?.profile).toBe('original');
		expect((await deps.store.getDownload('b'))?.profile).toBe('mp3-320');
	});

	it('keeps the group, marked gone, when the album answers 404', async () => {
		const { deps, downloads, fetchMock } = await partial(['a', 'b'], ['b'], () =>
			json({ error: 'Album not found' }, 404),
		);
		const before = await deps.store.getGroup('album:1');

		expect(await downloads.resumeGroup('album:1')).toBe('gone');

		expect(await deps.store.getGroup('album:1')).toEqual({ ...before, gone: true });
		expect((await deps.store.getDownload('a'))?.status).toBe('done');
		expect(trackFetches(fetchMock)).toEqual([]);
		// Read from the store, as after a reload, so its page offers removal only.
		expect(await readGroup(deps.store, 'album:1')).toMatchObject({ gone: true, total: 2 });
	});

	it('clears gone once a later resume succeeds', async () => {
		let listing = () => json({ error: 'Album not found' }, 404);
		const { deps, downloads } = await partial(['a', 'b'], ['b'], () => listing());
		await downloads.resumeGroup('album:1');

		listing = () => json([track('a')]);
		expect(await downloads.resumeGroup('album:1')).toBe('resumed');

		expect(await readGroup(deps.store, 'album:1')).toMatchObject({ gone: false, total: 1 });
	});

	for (const [name, listing] of [
		['no response', () => Promise.reject(new TypeError('Failed to fetch'))],
		['a 503', () => json({ error: 'down' }, 503)],
	] as const) {
		it(`changes nothing and reports a failure on ${name}`, async () => {
			const { deps, downloads, fetchMock } = await partial(['a', 'b'], ['b'], listing);
			const before = await deps.store.getGroup('album:1');

			expect(await downloads.resumeGroup('album:1')).toBe('failed');

			await flush();
			expect(await deps.store.getGroup('album:1')).toEqual(before);
			expect(downloads.statusOf('b')).toBe('error');
			expect(trackFetches(fetchMock)).toEqual([]);
		});
	}
});

describe('downloadPlaylist', () => {
	const COVER = '/api/covers/blue.jpg';

	function onAlbum(id: string): TrackResponse {
		return { ...track(id), album: { id: 'x', title: 'Blue', coverUrl: COVER } };
	}

	/** A playlist entry as the server lists it: a track plus its membership fields. */
	function entry(id: string) {
		return { ...track(id), playlistTrackId: `pt-${id}`, position: 0, addedAt: '2026-01-01' };
	}

	function json(body: unknown): Response {
		const text = JSON.stringify(body, (_, v) => (typeof v === 'bigint' ? Number(v) : v));
		return new Response(text, { headers: { 'Content-Type': 'application/json' } });
	}

	/** Lists the playlist as `listing()` says, and serves audio and the cover. */
	function server(listing: () => string[]) {
		return vi.fn<typeof fetch>(async (url) => {
			if (String(url).endsWith('/api/playlists/p/tracks')) return json(listing().map(entry));
			return String(url) === COVER ? new Response('jpeg-bytes') : audio();
		});
	}

	function trackFetches(fetchMock: ReturnType<typeof server>): string[] {
		return fetchMock.mock.calls.map(([url]) => trackIdOf(url)).filter(Boolean);
	}

	it("downloads a playlist as a group, in playlist order, with its first track's album cover", async () => {
		const { deps, downloads } = setup({ fetch: server(() => []) });

		expect(
			await downloads.downloadPlaylist('p', 'Mix', [onAlbum('c'), track('a'), track('b')]),
		).toBe('resumed');

		await vi.waitFor(() => expect(downloads.statusOfAll(['c', 'a', 'b'])).toBe('done'));
		await vi.waitFor(async () => {
			expect(await deps.store.getGroup('playlist:p')).toMatchObject({
				name: 'Mix',
				trackIds: ['c', 'a', 'b'],
				coverKey: 'album:x',
			});
		});
		expect((await deps.store.getDownload('a'))?.groupId).toBe('playlist:p');
		expect(await (await deps.store.getCover('album:x'))?.text()).toBe('jpeg-bytes');
		const group = await readGroup(deps.store, 'playlist:p');
		expect(group?.tracks.map((t) => t.id)).toEqual(['c', 'a', 'b']);
		expect(group?.origin).toEqual({ playlistId: 'p' });
	});

	it('fetches only an added track when pressed again', async () => {
		let listing = ['a', 'b'];
		const fetchMock = server(() => listing);
		const { deps, downloads } = setup({ fetch: fetchMock });
		await downloads.downloadPlaylist('p', 'Mix', listing.map(track));
		await vi.waitFor(() => expect(downloads.statusOfAll(['a', 'b'])).toBe('done'));
		fetchMock.mockClear();

		listing = ['a', 'c', 'b'];
		expect(await downloads.downloadPlaylist('p', 'Mix', listing.map(track))).toBe('resumed');

		await vi.waitFor(() => expect(downloads.statusOfAll(['a', 'c', 'b'])).toBe('done'));
		expect(trackFetches(fetchMock)).toEqual(['c']);
		expect((await deps.store.getGroup('playlist:p'))?.trackIds).toEqual(['a', 'c', 'b']);
		// The snapshot is a plain track, without the playlist's membership fields.
		expect((await deps.store.getDownload('c'))?.track).not.toHaveProperty('playlistTrackId');
	});

	it('takes on the playlist name as it is now when pressed again', async () => {
		const { deps, downloads } = setup({ fetch: server(() => ['a']) });
		await downloads.downloadPlaylist('p', 'Mix', [track('a')]);
		await vi.waitFor(() => expect(downloads.statusOf('a')).toBe('done'));

		expect(await downloads.downloadPlaylist('p', 'Late Mix', [track('a')])).toBe('resumed');

		expect((await deps.store.getGroup('playlist:p'))?.name).toBe('Late Mix');
	});

	it('removes a track that left when pressed again, unless something else wants it', async () => {
		let listing = ['a', 'b', 'c', 'd'];
		const { deps, downloads } = setup({ fetch: server(() => listing) });
		downloads.enqueueTrack(track('d'));
		await vi.waitFor(() => expect(downloads.statusOf('d')).toBe('done'));
		downloads.enqueueAlbum('1', 'Blue', [track('c')], null);
		await vi.waitFor(() => expect(downloads.statusOf('c')).toBe('done'));
		await downloads.downloadPlaylist('p', 'Mix', listing.map(track));
		await vi.waitFor(() => expect(downloads.statusOfAll(listing)).toBe('done'));

		listing = ['a'];
		expect(await downloads.downloadPlaylist('p', 'Mix', listing.map(track))).toBe('resumed');

		expect((await deps.store.getGroup('playlist:p'))?.trackIds).toEqual(['a']);
		expect(await deps.store.getDownload('b')).toBeNull();
		expect(await deps.blobs.has('track:b')).toBe(false);
		expect(await deps.blobs.has('track:c')).toBe(true);
		expect(await deps.blobs.has('track:d')).toBe(true);
	});

	it('fetches a track an album group already holds only once', async () => {
		const fetchMock = server(() => []);
		const { deps, downloads } = setup({ fetch: fetchMock });
		downloads.enqueueAlbum('1', 'Blue', [track('a'), track('b')], null);
		await vi.waitFor(() => expect(downloads.statusOfAll(['a', 'b'])).toBe('done'));
		fetchMock.mockClear();

		await downloads.downloadPlaylist('p', 'Mix', [track('b'), track('c')]);

		await vi.waitFor(() => expect(downloads.statusOfAll(['b', 'c'])).toBe('done'));
		expect(trackFetches(fetchMock)).toEqual(['c']);
		expect((await deps.store.getGroup('playlist:p'))?.trackIds).toEqual(['b', 'c']);
		expect((await deps.store.getGroup('album:1'))?.trackIds).toEqual(['a', 'b']);
	});
});
