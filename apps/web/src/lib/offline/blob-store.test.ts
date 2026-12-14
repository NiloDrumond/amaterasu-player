import { describe, expect, it } from 'vitest';
import { FetchIntoError, MemoryBlobStore } from './blob-store';

/** A 200 response whose body arrives in chunks of the given sizes, with its length. */
function audio(...chunkSizes: number[]): Response {
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			for (const size of chunkSizes) controller.enqueue(new Uint8Array(size));
			controller.close();
		},
	});
	const length = chunkSizes.reduce((sum, size) => sum + size, 0);
	return new Response(body, { headers: { 'Content-Length': String(length) } });
}

/** A store whose fetch answers every URL with `response()`. */
function serving(response: () => Response | Promise<Response>): MemoryBlobStore {
	return new MemoryBlobStore(async () => response());
}

const never = new AbortController().signal;

async function failureOf(promise: Promise<unknown>): Promise<FetchIntoError['failure']> {
	const error = await promise.then(
		() => null,
		(e: unknown) => e,
	);
	expect(error).toBeInstanceOf(FetchIntoError);
	return (error as FetchIntoError).failure;
}

describe('MemoryBlobStore', () => {
	it('stores the body, reporting cumulative bytes and the total as chunks arrive', async () => {
		const blobs = serving(() => audio(10, 10, 10));
		const seen: [number, number | null][] = [];

		const stored = await blobs.fetchInto('a', '/a', never, (bytes, total) =>
			seen.push([bytes, total]),
		);

		expect(stored).toBe(30);
		expect(seen).toEqual([
			[10, 30],
			[20, 30],
			[30, 30],
		]);
		expect(await blobs.has('a')).toBe(true);
		expect(await blobs.usage()).toBe(30);
	});

	it('reports no total when the response gives no length', async () => {
		const blobs = serving(() => new Response(new Uint8Array(5)));
		const totals: (number | null)[] = [];

		await blobs.fetchInto('a', '/a', never, (_bytes, total) => totals.push(total));

		expect(totals).toEqual([null]);
	});

	it('fetches the URL it is given, with the signal', async () => {
		const calls: [string, AbortSignal | null | undefined][] = [];
		const blobs = new MemoryBlobStore(async (url, init) => {
			calls.push([String(url), init?.signal]);
			return audio(5);
		});
		const controller = new AbortController();

		await blobs.fetchInto('a', '/api/tracks/a/download', controller.signal, () => {});

		expect(calls).toEqual([['/api/tracks/a/download', controller.signal]]);
	});

	it('sums the bytes of every stored key into usage, and frees a deleted key’s', async () => {
		const sizes = [15, 7];
		const blobs = serving(() => audio(sizes.shift() ?? 0));
		await blobs.fetchInto('a', '/a', never, () => {});
		await blobs.fetchInto('b', '/b', never, () => {});
		expect(await blobs.usage()).toBe(22);

		await blobs.delete('a');

		expect(await blobs.has('a')).toBe(false);
		expect(await blobs.usage()).toBe(7);
	});

	it('lists only the keys whose bytes all landed', async () => {
		let body!: ReadableStreamDefaultController<Uint8Array>;
		const held = new Response(
			new ReadableStream<Uint8Array>({
				start(controller) {
					body = controller;
				},
			}),
		);
		const responses = [audio(5), held, audio(5)];
		const blobs = new MemoryBlobStore(async () => responses.shift() ?? audio());
		await blobs.fetchInto('done', '/done', never, () => {});
		const inFlight = blobs.fetchInto('in-flight', '/in-flight', never, () => {});
		body.enqueue(new Uint8Array(3));
		await blobs.fetchInto('deleted', '/deleted', never, () => {});
		await blobs.delete('deleted');

		expect(await blobs.keys()).toEqual(['done']);

		body.close();
		await inFlight;
		expect((await blobs.keys()).sort()).toEqual(['done', 'in-flight']);
	});

	describe('a failed call stores nothing, and says why', () => {
		it('an HTTP error, with its status', async () => {
			const blobs = serving(() => new Response('not found', { status: 404 }));

			expect(await failureOf(blobs.fetchInto('a', '/a', never, () => {}))).toEqual({
				kind: 'http',
				status: 404,
			});
			expect(await blobs.has('a')).toBe(false);
		});

		it('no response at all, as a network failure', async () => {
			const blobs = new MemoryBlobStore(() => Promise.reject(new TypeError('network')));

			expect(await failureOf(blobs.fetchInto('a', '/a', never, () => {}))).toEqual({
				kind: 'network',
			});
			expect(await blobs.has('a')).toBe(false);
		});

		it('a body dropped part-way, as a network failure', async () => {
			const blobs = serving(
				() =>
					new Response(
						new ReadableStream<Uint8Array>({
							start(controller) {
								controller.enqueue(new Uint8Array(10));
								controller.error(new TypeError('connection reset'));
							},
						}),
						{ headers: { 'Content-Length': '30' } },
					),
			);

			expect(await failureOf(blobs.fetchInto('a', '/a', never, () => {}))).toEqual({
				kind: 'network',
			});
			expect(await blobs.has('a')).toBe(false);
			expect(await blobs.usage()).toBe(0);
		});

		it('an abort part-way through the body', async () => {
			let body!: ReadableStreamDefaultController<Uint8Array>;
			const blobs = serving(
				() =>
					new Response(
						new ReadableStream<Uint8Array>({
							start(controller) {
								body = controller;
							},
						}),
					),
			);
			const controller = new AbortController();
			const seen: number[] = [];

			const call = blobs.fetchInto('a', '/a', controller.signal, (bytes) => {
				seen.push(bytes);
				if (bytes === 10) controller.abort();
			});
			await new Promise((resolve) => setTimeout(resolve));
			body.enqueue(new Uint8Array(10));

			expect(await failureOf(call)).toEqual({ kind: 'abort' });
			expect(seen).toEqual([10]);
			expect(await blobs.has('a')).toBe(false);
		});

		it('an abort before the response arrives', async () => {
			const blobs = new MemoryBlobStore(() => new Promise<Response>(() => {}));
			const controller = new AbortController();

			const call = blobs.fetchInto('a', '/a', controller.signal, () => {});
			controller.abort();

			expect(await failureOf(call)).toEqual({ kind: 'abort' });
			expect(await blobs.has('a')).toBe(false);
		});
	});
});
