import type { CurrentUserResponse } from '$lib/bindings/response/auth/current-user-response';

export type GuardOutcome = 'authenticated' | 'login' | 'offline' | 'error';

/**
 * The one place a failed `getCurrentUser()` is interpreted, shared by every
 * route guard. Only a genuine 401 means "not logged in"; a 429 or 5xx must
 * never read as a logout.
 *
 * It takes no connectivity argument on purpose: `navigator.onLine` reports
 * true on a LAN with the server down, so a network failure (a null status,
 * which `api()` produces only when the fetch itself throws) is the one honest
 * offline signal.
 */
export function classifyGuardResult(status: number | null): GuardOutcome {
	if (status === 401) return 'login';
	if (status === null) return 'offline';
	if (status >= 400) return 'error';
	return 'authenticated';
}

export type SessionResolution =
	| { kind: 'authenticated'; user: CurrentUserResponse; stale: boolean }
	| { kind: 'login' }
	| { kind: 'offline' }
	| { kind: 'error' };

/**
 * `classifyGuardResult` for the guard that can open from a cached profile.
 * The cached profile only ever answers when the server could not: any response
 * from the server wins over it.
 */
export function resolveSession(
	status: number | null,
	user: CurrentUserResponse | null,
	cached: CurrentUserResponse | null,
): SessionResolution {
	const outcome = classifyGuardResult(status);
	if (outcome === 'offline' && cached) {
		return { kind: 'authenticated', user: cached, stale: true };
	}
	if (outcome === 'authenticated') {
		return user ? { kind: 'authenticated', user, stale: false } : { kind: 'error' };
	}
	return { kind: outcome };
}
