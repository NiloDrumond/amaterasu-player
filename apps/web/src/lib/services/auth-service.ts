import type { CurrentUserResponse } from '$lib/bindings/response/auth/current-user-response';
import type { SignInEmailParams } from '$lib/bindings/request/auth/sign-in-email-params';
import type { SignInResponse } from '$lib/bindings/response/auth/sign-in-response';
import { isCrossOriginMode } from '$lib/config';
import type { UserPreferences } from '$lib/bindings/response/user/user-preferences';
import { api, type Result } from './api';
import { clearCachedUser, writeCachedUser } from './offline-identity';
import { forgetSessionCredential, keepSessionCredential } from './session-credential';

type Fetch = typeof fetch;

/**
 * Every guard asks through here, so this is where the cached profile follows
 * the server's answer. A 401 clears it, otherwise a signed-out user keeps a
 * shell that looks signed in. A failure leaves it alone: neither a 5xx nor an
 * unreachable server says anything about who is signed in. The session
 * credential follows the same rule, so a cold start with no connection keeps it.
 */
export async function getCurrentUser(fetch: Fetch): Promise<Result<CurrentUserResponse>> {
	const result = await api<CurrentUserResponse>(fetch, '/api/auth/me');
	if (result.data) writeCachedUser(result.data);
	else if (result.status === 401) {
		clearCachedUser();
		await forgetSessionCredential();
	}
	return result;
}

/**
 * Talking to a Server on another origin, the session cookie is never sent, so
 * sign-in asks for the session id and keeps it for the bearer header. The
 * browser's sign-in never asks: its session stays in the HttpOnly cookie.
 */
export async function signIn(fetch: Fetch, params: SignInEmailParams): Promise<Result<void>> {
	if (!isCrossOriginMode()) {
		return api<void>(fetch, '/api/auth/sign-in', { method: 'POST', body: params });
	}
	const result = await api<SignInResponse>(fetch, '/api/auth/sign-in', {
		method: 'POST',
		body: { ...params, client: 'app' } satisfies SignInEmailParams,
	});
	if (result.error !== null) return result;
	await keepSessionCredential(result.data.sessionId);
	return { data: undefined, error: null, status: result.status };
}

/** The request carries the session, so it is forgotten only once the request is done. */
export async function signOut(fetch: Fetch): Promise<Result<void>> {
	clearCachedUser();
	try {
		return await api<void>(fetch, '/api/auth/sign-out', { method: 'POST' });
	} finally {
		await forgetSessionCredential();
	}
}

export function updatePreferences(
	fetch: Fetch,
	preferences: UserPreferences,
): Promise<Result<void>> {
	return api<void>(fetch, '/api/auth/me/preferences', {
		method: 'PUT',
		body: { preferences },
	});
}
