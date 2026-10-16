import adapter from '@sveltejs/adapter-static';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	kit: {
		// `fallback` makes every unmatched path serve the SPA shell, so a deep
		// link like /albums/<id> is routed by the client rather than 404ing.
		adapter: adapter({ fallback: 'index.html' }),
	},
};

export default config;
