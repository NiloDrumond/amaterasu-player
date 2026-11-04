import { vi } from 'vitest';
import type { CurrentUserResponse } from '$lib/bindings/response/auth/current-user-response';

export function makeUser(overrides: Partial<CurrentUserResponse> = {}): CurrentUserResponse {
	return {
		name: 'Nilo',
		email: 'nilo@example.com',
		role: 'user',
		preferences: { tableColumns: {}, volume: null },
		...overrides,
	};
}

/** Installs an in-memory `localStorage`. Pair with `vi.unstubAllGlobals()`. */
export function stubLocalStorage() {
	const store = new Map<string, string>();
	const storage = {
		getItem: (k: string) => store.get(k) ?? null,
		setItem: (k: string, v: string) => void store.set(k, v),
		removeItem: (k: string) => void store.delete(k),
		values: () => [...store.values()],
	};
	vi.stubGlobal('localStorage', storage);
	return storage;
}
