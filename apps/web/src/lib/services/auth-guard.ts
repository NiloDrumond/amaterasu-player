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
