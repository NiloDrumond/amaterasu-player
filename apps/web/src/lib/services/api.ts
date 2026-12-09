import { browser } from '$app/environment';
import { getApiBase, isCrossOriginMode } from '$lib/config';
import { logger } from './logger';
import { heldSessionCredential } from './session-credential';

export type Result<T> =
	| { data: T; error: null; status: number }
	| { data: null; error: string; status: number | null };

type Fetch = typeof fetch;

/**
 * A success status with a body that is not the API's. Reported as a bad gateway,
 * not as the 200 it claimed: every reader of `status` then treats it as a server
 * that cannot be reached, as it would a captive portal's page, and a session
 * recheck does not take it for a definite answer that would rerun the layout.
 */
const BAD_RESPONSE_STATUS = 502;

function httpFallback(res: Response): string {
	return res.statusText || `HTTP ${res.status}`;
}

export async function api<T>(
	fetch: Fetch,
	url: string,
	options?: { method?: string; body?: unknown },
): Promise<Result<T>> {
	const method = options?.method ?? 'GET';
	try {
		const fetchOptions: RequestInit = {};
		if (options?.method) fetchOptions.method = options.method;

		const headers: Record<string, string> = {};
		if (options?.body !== undefined) {
			headers['Content-Type'] = 'application/json';
			fetchOptions.body = JSON.stringify(options.body);
		}
		// Only a Server on another origin needs it: same origin, the browser
		// sends the HttpOnly cookie, and a script never sees the session.
		const credential = isCrossOriginMode() ? await heldSessionCredential() : null;
		if (credential) headers.Authorization = `Bearer ${credential}`;
		if (Object.keys(headers).length > 0) fetchOptions.headers = headers;

		// Callers pass origin-relative paths; the base decides which server
		// that is. An empty base leaves the path exactly as it was.
		const res = await fetch(`${getApiBase()}${url}`, fetchOptions);

		if (!res.ok) {
			let errorMessage: string;
			try {
				const body = await res.json();
				// `statusText` is empty over HTTP/2 and HTTP/3, which have no
				// reason phrase — and an empty error string reads as success at
				// every `if (error)` call site, so never return one.
				errorMessage = (typeof body.error === 'string' && body.error) || httpFallback(res);
			} catch {
				errorMessage = httpFallback(res);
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
		let data: T;
		try {
			data = (await res.json()) as T;
		} catch (err) {
			// Only a parse failure lands here as a bad answer: something reached
			// us, such as a captive portal or a misrouted proxy, but it was not
			// the API. A connection lost mid-body is a TypeError, and an outage.
			if (!(err instanceof SyntaxError)) throw err;
			if (browser) logger.error('API response was not JSON', { url, method, status: res.status });
			return { data: null, error: 'Invalid response from server', status: BAD_RESPONSE_STATUS };
		}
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
