import { describe, expect, it } from 'vitest';
import { uuidV4 } from './uuid';

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('uuidV4', () => {
	it('makes a v4 UUID', () => {
		expect(uuidV4()).toMatch(V4);
	});

	it('makes one without randomUUID, which an insecure origin such as a LAN address lacks', () => {
		const insecure = { getRandomValues: crypto.getRandomValues.bind(crypto) };

		const ids = new Set(Array.from({ length: 50 }, () => uuidV4(insecure)));

		for (const id of ids) expect(id).toMatch(V4);
		expect(ids.size).toBe(50);
	});
});
