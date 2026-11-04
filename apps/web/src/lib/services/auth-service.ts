import type { CurrentUserResponse } from '$lib/bindings/response/auth/current-user-response';
import type { SignInEmailParams } from '$lib/bindings/request/auth/sign-in-email-params';
import type { UserPreferences } from '$lib/bindings/response/user/user-preferences';
import { api, type Result } from './api';
import { clearCachedUser, writeCachedUser } from './offline-identity';

type Fetch = typeof fetch;

/**
 * Every guard asks through here, so this is where the cached profile follows
 * the server's answer. A 401 clears it, otherwise a signed-out user keeps a
 * shell that looks signed in. A failure leaves it alone: neither a 5xx nor an
 * unreachable server says anything about who is signed in.
 */
export async function getCurrentUser(fetch: Fetch): Promise<Result<CurrentUserResponse>> {
	const result = await api<CurrentUserResponse>(fetch, '/api/auth/me');
	if (result.data) writeCachedUser(result.data);
	else if (result.status === 401) clearCachedUser();
	return result;
}

export function signIn(
	fetch: Fetch,
	params: SignInEmailParams,
): Promise<Result<CurrentUserResponse>> {
	return api<CurrentUserResponse>(fetch, '/api/auth/sign-in', { method: 'POST', body: params });
}

export function signOut(fetch: Fetch): Promise<Result<void>> {
	clearCachedUser();
	return api<void>(fetch, '/api/auth/sign-out', { method: 'POST' });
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
