// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		interface Error {
			message: string;
			offline?: boolean;
		}
		// interface Locals {}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}

	interface ImportMetaEnv {
		/** Dev-only: the Server a non-production build talks to. Empty means same origin. */
		readonly VITE_DEV_API_BASE?: string;
	}
}

export {};
