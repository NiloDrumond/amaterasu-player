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
		// The app's origin stays https://localhost in both builds, the origin the
		// Server's CORS rules allow.
		androidScheme: 'https',
		// Dev only: lets a dev build talk to a LAN `http://` Server.
		cleartext: dev,
	},
	android: {
		// Dev only: the page is https://localhost, so a LAN `http://` Server is
		// mixed content, which the WebView blocks unless this is set.
		allowMixedContent: dev,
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
