import type { CurrentUserResponse } from '$lib/bindings/response/auth/current-user-response';

const STORAGE_KEY = 'amaterasu.cached-user';

function isCurrentUser(value: unknown): value is CurrentUserResponse {
	if (typeof value !== 'object' || value === null) return false;
	const { id, name, email, role, preferences } = value as Record<string, unknown>;
	// A profile cached before it carried an id is not used: the Outbox needs the
	// id, and the next load that reaches the server caches it again.
	return (
		typeof id === 'string' &&
		typeof name === 'string' &&
		typeof email === 'string' &&
		typeof role === 'string' &&
		typeof preferences === 'object' &&
		preferences !== null
	);
}

/**
 * The last profile the server returned, so the signed-in shell can open with
 * no network. Display data only: the session cookie remains the credential,
 * and this grants no server access.
 *
 * Every access is guarded because `localStorage` can throw (private mode,
 * blocked site data). A write that fails costs only the offline shell.
 */
export function readCachedUser(): CurrentUserResponse | null {
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (raw === null) return null;
		const parsed: unknown = JSON.parse(raw);
		return isCurrentUser(parsed) ? parsed : null;
	} catch {
		return null;
	}
}

export function writeCachedUser(user: CurrentUserResponse): void {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(user));
	} catch {
		// Best effort, see above.
	}
}

export function clearCachedUser(): void {
	try {
		localStorage.removeItem(STORAGE_KEY);
	} catch {
		// Best effort, see above.
	}
}
