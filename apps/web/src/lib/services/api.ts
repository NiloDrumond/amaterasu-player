import { browser } from '$app/environment';
import { getApiBase } from '$lib/config';
import { logger } from './logger';

export type Result<T> =
	| { data: T; error: null; status: number }
	| { data: null; error: string; status: number | null };

type Fetch = typeof fetch;

export async function api<T>(
	fetch: Fetch,
	url: string,
	options?: { method?: string; body?: unknown },
): Promise<Result<T>> {
	const method = options?.method ?? 'GET';
	try {
		const fetchOptions: RequestInit = {};
		if (options?.method) fetchOptions.method = options.method;

		if (options?.body !== undefined) {
			fetchOptions.headers = { 'Content-Type': 'application/json' };
			fetchOptions.body = JSON.stringify(options.body);
		}

		// Callers pass origin-relative paths; the base decides which server
		// that is. An empty base leaves the path exactly as it was.
		const res = await fetch(`${getApiBase()}${url}`, fetchOptions);

		if (!res.ok) {
			let errorMessage: string;
			try {
				const body = await res.json();
				errorMessage = typeof body.error === 'string' ? body.error : res.statusText;
			} catch {
				errorMessage = res.statusText;
			}

			// Server-side failures are actionable; client 4xx (auth, validation)
			// are expected flow and would just be noise.
			if (browser && res.status >= 500) {
				logger.error('API request failed', {
					url,
					method,
					status: res.status,
					error: errorMessage,
				});
			}

			return {
				data: null,
				error: errorMessage,
				status: res.status,
			};
		}

		if (res.status === 204 || res.headers?.get('content-length') === '0') {
			return { data: null as unknown as T, error: null, status: res.status };
		}
		const data = (await res.json()) as T;
		return { data, error: null, status: res.status };
	} catch {
		if (browser) {
			logger.error('API network error', { url, method });
		}
		return {
			data: null,
			error: 'Network error',
			status: null,
		};
	}
}
