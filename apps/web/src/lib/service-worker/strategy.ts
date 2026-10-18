export type Route = 'bypass' | 'asset' | 'navigate' | 'network';

/**
 * Paths nginx proxies to the Rust API. The worker must never answer these:
 * `/admin/logs` is a proxied page rather than a client route, and `/api/`
 * carries Range-requested audio. These mirror the nginx locations but are not
 * identical: nginx matches bare prefixes (`location /health` also matches
 * `/healthz`), while this matches on a `/` boundary. The worker is deliberately
 * the stricter side, so it never claims a client route nginx would proxy.
 */
export const SERVER_OWNED_PREFIXES = ['/api/', '/health', '/admin/logs'] as const;

function isServerOwned(pathname: string): boolean {
	return SERVER_OWNED_PREFIXES.some(
		(prefix) =>
			pathname === prefix || pathname.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`),
	);
}

export function routeFor(
	url: URL,
	method: string,
	isNavigation: boolean,
	isPrecached: (pathname: string) => boolean,
): Route {
	if (method !== 'GET' || isServerOwned(url.pathname)) return 'bypass';
	if (isNavigation) return 'navigate';
	if (isPrecached(url.pathname)) return 'asset';
	return 'network';
}
