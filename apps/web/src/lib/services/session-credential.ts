/**
 * The session id the app sends as `Authorization: Bearer`, in cross-origin
 * mode only. The web deployment never holds one: its session lives in an
 * HttpOnly cookie that no script can read.
 */

/** Where the credential survives a restart. P6b adds a `@capacitor/preferences` one. */
export interface CredentialStore {
	load(): Promise<string | null>;
	save(sessionId: string): Promise<void>;
	clear(): Promise<void>;
}

const STORAGE_KEY = 'amaterasu.session-credential';

/**
 * Backed by `localStorage`, for the browser walkthrough at `https://localhost`.
 * Every access is guarded because `localStorage` can throw (private mode,
 * blocked site data); a failed write costs only staying signed in on reload.
 */
export const localStorageCredentialStore: CredentialStore = {
	async load() {
		try {
			return localStorage.getItem(STORAGE_KEY);
		} catch {
			return null;
		}
	},
	async save(sessionId) {
		try {
			localStorage.setItem(STORAGE_KEY, sessionId);
		} catch {
			// Best effort, see above.
		}
	},
	async clear() {
		try {
			localStorage.removeItem(STORAGE_KEY);
		} catch {
			// Best effort, see above.
		}
	},
};

let store: CredentialStore = localStorageCredentialStore;
/** Read from the store once, on first use, then kept in memory. */
let held: Promise<string | null> | null = null;

export function setCredentialStore(next: CredentialStore): void {
	store = next;
	held = null;
}

export function heldSessionCredential(): Promise<string | null> {
	held ??= store.load();
	return held;
}

export async function keepSessionCredential(sessionId: string): Promise<void> {
	held = Promise.resolve(sessionId);
	await store.save(sessionId);
}

export async function forgetSessionCredential(): Promise<void> {
	held = Promise.resolve(null);
	await store.clear();
}

/** Drops the in-memory copy, as a reload does. */
export function resetSessionCredentialForTests(): void {
	held = null;
}
