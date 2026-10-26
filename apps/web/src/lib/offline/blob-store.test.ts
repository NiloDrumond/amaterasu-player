import { describe, expect, it } from 'vitest';
import { MemoryBlobStore } from './blob-store';

function streamOf(...chunkSizes: number[]): ReadableStream<Uint8Array> {
	return new ReadableStream({
		start(controller) {
			for (const size of chunkSizes) controller.enqueue(new Uint8Array(size));
			controller.close();
		},
	});
}

describe('MemoryBlobStore', () => {
	it('reports cumulative bytes as chunks arrive', async () => {
		const blobs = new MemoryBlobStore();
		const seen: number[] = [];

		await blobs.put('a', streamOf(10, 10, 10), (n) => seen.push(n));

		expect(seen).toEqual([10, 20, 30]);
	});

	it('has a key only after it is put', async () => {
		const blobs = new MemoryBlobStore();

		expect(await blobs.has('a')).toBe(false);
		await blobs.put('a', streamOf(5), () => {});
		expect(await blobs.has('a')).toBe(true);
	});

	it('sums the bytes of every stored key into usage', async () => {
		const blobs = new MemoryBlobStore();
		await blobs.put('a', streamOf(10, 5), () => {});
		await blobs.put('b', streamOf(7), () => {});

		expect(await blobs.usage()).toBe(22);
	});

	it('frees a deleted key’s bytes from usage', async () => {
		const blobs = new MemoryBlobStore();
		await blobs.put('a', streamOf(10), () => {});
		await blobs.put('b', streamOf(7), () => {});

		await blobs.delete('a');

		expect(await blobs.has('a')).toBe(false);
		expect(await blobs.usage()).toBe(7);
	});

	it('stores nothing when the stream fails mid-way', async () => {
		const blobs = new MemoryBlobStore();
		const failing = new ReadableStream<Uint8Array>({
			pull(controller) {
				controller.enqueue(new Uint8Array(10));
				controller.error(new Error('connection reset'));
			},
		});

		await expect(blobs.put('a', failing, () => {})).rejects.toThrow('connection reset');

		expect(await blobs.has('a')).toBe(false);
		expect(await blobs.usage()).toBe(0);
	});
});
