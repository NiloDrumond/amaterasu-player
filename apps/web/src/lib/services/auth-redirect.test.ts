import { describe, expect, it } from 'vitest';
import { safeRedirect } from './auth-redirect';

describe('safeRedirect', () => {
	it('allows a same-site path', () => {
		expect(safeRedirect('/albums/123')).toBe('/albums/123');
	});

	it('falls back to the root when there is no target', () => {
		expect(safeRedirect(null)).toBe('/');
		expect(safeRedirect('')).toBe('/');
	});

	it('rejects an absolute URL', () => {
		expect(safeRedirect('https://evil.example/phish')).toBe('/');
	});

	it('rejects a protocol-relative URL', () => {
		// `//evil.example` starts with a slash but is another origin.
		expect(safeRedirect('//evil.example')).toBe('/');
	});
});
