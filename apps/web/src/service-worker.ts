/// <reference types="@sveltejs/kit" />
/// <reference lib="esnext" />
/// <reference lib="webworker" />
import { base, build, files, version } from '$service-worker';
import { routeFor } from '$lib/service-worker/strategy';

const sw = self as unknown as ServiceWorkerGlobalScope;

const CACHE = `cache-${version}`;
const SHELL = `${base}/`;
const ASSETS = new Set<string>([...build, ...files]);

sw.addEventListener('install', (event) => {
	event.waitUntil(
		(async () => {
			const cache = await caches.open(CACHE);
			await cache.addAll([...build, ...files]);
			// `build` and `files` do not include the SPA fallback document;
			// without it a cold offline launch has no shell to render.
			await cache.add(new Request(SHELL, { cache: 'reload' }));
			await sw.skipWaiting();
		})(),
	);
});

sw.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			for (const key of await caches.keys()) {
				if (key !== CACHE) await caches.delete(key);
			}
			await sw.clients.claim();
		})(),
	);
});

async function cacheFirst(request: Request): Promise<Response> {
	const cache = await caches.open(CACHE);
	return (await cache.match(request)) ?? fetch(request);
}

async function networkFirstShell(request: Request): Promise<Response> {
	try {
		return await fetch(request);
	} catch (err) {
		const shell = await (await caches.open(CACHE)).match(SHELL);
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
			event.respondWith(cacheFirst(request));
			return;
		case 'navigate':
			event.respondWith(networkFirstShell(request));
			return;
		case 'network':
			event.respondWith(networkFirst(request));
			return;
	}
});
