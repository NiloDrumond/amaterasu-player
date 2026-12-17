import adapter from '@sveltejs/adapter-static';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	kit: {
		// `fallback` makes every unmatched path serve the SPA shell, so a deep
		// link like /albums/<id> is routed by the client rather than 404ing.
		adapter: adapter({ fallback: 'index.html' }),
		// Registered by hand in hooks.client.ts, in the browser only: inside the
		// Capacitor app the bundle ships in the APK, and a service worker's cached
		// shell could serve an old bundle after an app update.
		serviceWorker: { register: false },
	},
};

export default config;
