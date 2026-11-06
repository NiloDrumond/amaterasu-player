import { describe, expect, it } from 'vitest';
import { pageSection } from './page-section';

describe('pageSection', () => {
	it('names the app on the home page', () => {
		expect(pageSection('/')).toEqual({ label: 'Amaterasu', href: '/' });
	});

	it('resolves a list route to its own section', () => {
		expect(pageSection('/tracks')).toEqual({ label: 'Tracks', href: '/tracks' });
		expect(pageSection('/playlists')).toEqual({ label: 'Playlists', href: '/playlists' });
	});

	it('resolves the Downloads page to its own section', () => {
		expect(pageSection('/downloads')).toEqual({ label: 'Downloads', href: '/downloads' });
	});

	it('resolves a detail route to the list it belongs to', () => {
		expect(pageSection('/albums/0191c3ca-1e8f-7000-8000-000000000000')).toEqual({
			label: 'Albums',
			href: '/albums',
		});
	});

	it('collapses every admin route to one section', () => {
		expect(pageSection('/admin')).toEqual({ label: 'Admin', href: '/admin' });
		expect(pageSection('/admin/tracks/deleted')).toEqual({ label: 'Admin', href: '/admin' });
	});

	it('tolerates a trailing slash', () => {
		expect(pageSection('/albums/')).toEqual({ label: 'Albums', href: '/albums' });
	});

	// `startsWith` alone would match this against `/albums`, putting the wrong
	// breadcrumb on any future route that merely shares a prefix.
	it('matches whole path segments, not string prefixes', () => {
		expect(pageSection('/albumsomething')).toBeNull();
	});

	it('returns null for a route with no section', () => {
		expect(pageSection('/nope')).toBeNull();
	});
});
