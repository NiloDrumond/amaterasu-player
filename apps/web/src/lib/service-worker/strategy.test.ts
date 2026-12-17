import { describe, expect, it } from 'vitest';
import { routeFor } from './strategy';

const PRECACHED = new Set(['/_app/immutable/x.js', '/icon-192.png']);
const precached = (pathname: string) => PRECACHED.has(pathname);

function route(path: string, method = 'GET', isNav = false) {
	return routeFor(new URL(path, 'http://localhost'), method, isNav, precached);
}

describe('routeFor', () => {
	it('bypasses every /api/ request', () => {
		// The one that fails silently: a Range request answered from a cached
		// full body breaks seeking, so audio streams must never touch the cache.
		expect(route('/api/tracks/1/stream')).toBe('bypass');
	});

	it('bypasses /health and /admin/logs', () => {
		expect(route('/health')).toBe('bypass');
		expect(route('/admin/logs', 'GET', true)).toBe('bypass');
	});

	it('matches server-owned prefixes on a / boundary only', () => {
		// Collapsing the boundary to a bare startsWith would keep every other
		// test green while bypassing client routes like these.
		expect(route('/healthcheck.png')).toBe('network');
		expect(route('/admin/logsomething')).toBe('network');
	});

	it('bypasses non-GET requests', () => {
		expect(route('/api/auth/sign-in', 'POST')).toBe('bypass');
	});

	it('serves hashed build assets as assets', () => {
		expect(route('/_app/immutable/x.js')).toBe('asset');
	});

	it('serves static files as assets', () => {
		expect(route('/icon-192.png')).toBe('asset');
	});

	it('routes navigations to the network first', () => {
		expect(route('/albums/1', 'GET', true)).toBe('navigate');
	});

	it('routes anything else to the network', () => {
		expect(route('/unknown.txt')).toBe('network');
	});
});
