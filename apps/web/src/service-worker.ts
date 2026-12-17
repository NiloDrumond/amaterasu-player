/// <reference types="@sveltejs/kit" />
/// <reference lib="esnext" />
/// <reference lib="webworker" />
import { build, files, version } from '$service-worker';
import { routeFor } from '$lib/service-worker/strategy';
import { isGatewayFailure } from '$lib/utils/gateway-failure';

const sw = self as unknown as ServiceWorkerGlobalScope;

// Not imported with the rest: the dev build of `$service-worker` has no `base`,
// and a missing export stops the worker registering at all.
const base = sw.location.pathname.split('/').slice(0, -1).join('/');
const CACHE = `cache-${version}`;
const SHELL = `${base}/`;
const ASSETS = new Set<string>([...build, ...files]);

sw.addEventListener('install', (event) => {
	event.waitUntil(
		(async () => {
			try {
				const cache = await caches.open(CACHE);
				await cache.addAll([...build, ...files]);
				// `build` and `files` do not include the SPA fallback document;
				// without it a cold offline launch has no shell to render.
				await cache.add(new Request(SHELL, { cache: 'reload' }));
				await sw.skipWaiting();
			} catch (err) {
				// A rejected precache leaves the worker uninstalled, so offline
				// never works and nothing says why. Log it, then rethrow: the
				// install must still fail closed so the previous worker keeps
				// serving.
				console.error('[sw] precache failed; offline support is not installed', err);
				throw err;
			}
		})(),
	);
});

sw.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			// Only purge this app's own stale shell caches. Cache Storage is
			// shared across the origin, so deleting every other key would
			// destroy anything else stored there, such as downloaded audio.
			for (const key of await caches.keys()) {
				if (key !== CACHE && key.startsWith('cache-')) await caches.delete(key);
			}
			await sw.clients.claim();
		})(),
	);
});

async function cacheFirst(event: FetchEvent): Promise<Response> {
	const request = event.request;
	const cache = await caches.open(CACHE);
	const cached = await cache.match(request);
	if (cached) return cached;
	const response = await fetch(request);
	// Browser storage is evictable, and persistence is requested only with the
	// first download and may be refused, so one evicted precached chunk would
	// break offline for that route until the next deploy. Repair it on a miss. This is the one deliberate,
	// narrow exception to "only install writes to the cache": only a 200 of
	// type `basic` is stored, never a non-ok, opaque or redirect response.
	// The write is off the response path and its failure is swallowed: under
	// storage pressure (QuotaExceededError) a failed or slow put must not fail
	// a request that already has its response, so it degrades to the old
	// miss -> fetch -> return behaviour.
	if (response.status === 200 && response.type === 'basic') {
		event.waitUntil(cache.put(request, response.clone()).catch(() => {}));
	}
	return response;
}

async function networkFirstShell(request: Request): Promise<Response> {
	const cachedShell = async () => (await caches.open(CACHE)).match(SHELL);
	try {
		const response = await fetch(request);
		// A proxy with nothing behind it answers with its own error page, which
		// would stand in for the app. The shell can still open what is on the device.
		if (isGatewayFailure(response.status)) return (await cachedShell()) ?? response;
		return response;
	} catch (err) {
		const shell = await cachedShell();
		if (shell) return shell;
		throw err;
	}
}

async function networkFirst(request: Request): Promise<Response> {
	try {
		return await fetch(request);
	} catch (err) {
		const cached = await (await caches.open(CACHE)).match(request);
		if (cached) return cached;
		throw err;
	}
}

sw.addEventListener('fetch', (event) => {
	// In dev Vite serves the assets; caching them breaks HMR.
	if (import.meta.env.DEV) return;

	const request = event.request;
	const route = routeFor(
		new URL(request.url),
		request.method,
		request.mode === 'navigate',
		(pathname) => ASSETS.has(pathname),
	);

	switch (route) {
		case 'bypass':
			return;
		case 'asset':
			event.respondWith(cacheFirst(event));
			return;
		case 'navigate':
			event.respondWith(networkFirstShell(request));
			return;
		case 'network':
			event.respondWith(networkFirst(request));
			return;
	}
});
