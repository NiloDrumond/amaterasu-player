import { getContext, setContext } from 'svelte';

const KEY = Symbol('page-heading');

/**
 * The item half of the mobile header's breadcrumb — the album, artist,
 * playlist or collection you are currently inside.
 *
 * The section half is derived from the route instead (see `pageSection`); only
 * the item needs loaded data, so only the item needs a page to announce it.
 */
export class PageHeading {
	item = $state<string | null>(null);
}

export function setPageHeading(): PageHeading {
	return setContext(KEY, new PageHeading());
}

export function getPageHeading(): PageHeading {
	return getContext<PageHeading>(KEY);
}

/**
 * Publish the current page's item name to the mobile header, for as long as
 * this page is mounted.
 *
 * Clearing on teardown is the point: navigating from an album back to the
 * album list would otherwise leave `· The Dark Side of the Moon` stranded in
 * the header, and every list page would have to clear it defensively.
 */
export function usePageItem(name: () => string | null): void {
	const heading = getPageHeading();
	$effect(() => {
		heading.item = name();
		return () => {
			heading.item = null;
		};
	});
}
