export type PageSection = {
	/** Breadcrumb label, matching the sidebar's wording for the same place. */
	label: string;
	/** The section root, so the breadcrumb can navigate back out of a detail page. */
	href: string;
};

/**
 * Section labels keyed by their route root. Admin is deliberately one entry
 * rather than one per screen: those pages keep their own visible heading, and
 * the breadcrumb is only there to say which part of the app you are in.
 */
const SECTIONS: readonly PageSection[] = [
	{ label: 'Admin', href: '/admin' },
	{ label: 'Albums', href: '/albums' },
	{ label: 'Artists', href: '/artists' },
	{ label: 'Collections', href: '/collections' },
	{ label: 'Downloads', href: '/downloads' },
	{ label: 'Playlists', href: '/playlists' },
	{ label: 'Search', href: '/search' },
	{ label: 'Tags', href: '/tags' },
	{ label: 'Tracks', href: '/tracks' },
];

const HOME: PageSection = { label: 'Amaterasu', href: '/' };

/**
 * The section a pathname belongs to, for the mobile header's breadcrumb.
 *
 * Derived from the route rather than declared by each page, so a detail screen
 * inherits its list's label without having to repeat it.
 */
export function pageSection(pathname: string): PageSection | null {
	// A lone trailing slash is the same place as the path without it, and would
	// otherwise fail the exact-match test below.
	const path = pathname.length > 1 ? pathname.replace(/\/$/, '') : pathname;
	if (path === '/') return HOME;
	return SECTIONS.find(({ href }) => path === href || path.startsWith(`${href}/`)) ?? null;
}
