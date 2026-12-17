import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Which build this is: `development` or `production`. The mise tasks set it
 * and build the web bundle with the same `--mode`, so the bundle's scheme rule
 * (`buildRules` in apps/web) and the shell's network rules always agree.
 * Anything but `development` is a release build, so a forgotten variable can
 * never ship cleartext.
 */
const dev = process.env.AMATERASU_MOBILE_MODE === 'development';

const config: CapacitorConfig = {
	// Fixed forever once installs exist: changing it makes a different app.
	appId: 'dev.amaterasu.player',
	appName: 'Amaterasu',
	webDir: '../web/build',
	server: {
		// Release: https://localhost, the origin the Server's CORS rules always
		// allow. Dev: http://localhost, so a LAN `http://` Server is not mixed
		// content. The WebView blocks mixed-content `<img>` and `<audio>` even
		// with `allowMixedContent`, so that setting alone left covers and
		// playback broken. http://localhost is still a secure context. The dev
		// Server must list it: CORS_ALLOWED_ORIGINS=http://localhost.
		androidScheme: dev ? 'http' : 'https',
		// Dev only: lets a dev build talk to a LAN `http://` Server.
		cleartext: dev,
	},
	plugins: {
		// Capacitor 8's default, spelled out: the web layout already pads with
		// `env(safe-area-inset-*)` under `viewport-fit=cover`, and this keeps
		// those values right (or pads the WebView on older WebViews).
		SystemBars: {
			insetsHandling: 'css',
		},
	},
};

export default config;
