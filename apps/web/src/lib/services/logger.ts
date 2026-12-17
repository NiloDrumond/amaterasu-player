import { browser } from '$app/environment';
import { getApiBase, isCrossOriginMode } from '$lib/config';
import { heldSessionCredential } from './session-credential';

// Buffered client-side log/error reporter. Errors and manual log calls are
// queued and flushed in batches to `/api/client-logs`, which forwards them to
// Loki as the `service=amaterasu-web` stream. The user identity is stamped
// server-side from the session (the cookie, or the bearer header in
// cross-origin mode), so nothing identifying is sent in the batch.

export type LogLevel = 'error' | 'warn' | 'info';

type LogContext = Record<string, unknown>;

interface QueuedEntry {
	level: LogLevel;
	message: string;
	stack?: string;
	url: string;
	route?: string;
	ts: number;
	context?: LogContext;
}

const ENDPOINT = '/api/client-logs';
const FLUSH_INTERVAL_MS = 5000;
const MAX_QUEUE = 20;
const MAX_TEXT_LEN = 8192;

let queue: QueuedEntry[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
// True while a flush request is in flight. Prevents overlapping sends and,
// together with raw `fetch` + swallowed errors, prevents any feedback loop
// where reporting a failure would itself generate more logs.
let sending = false;
let initialized = false;

function enqueue(level: LogLevel, message: string, context?: LogContext, stack?: string) {
	if (!browser) return;
	try {
		const route = typeof context?.route === 'string' ? context.route : undefined;
		queue.push({
			level,
			message: truncate(message),
			stack: stack ? truncate(stack) : undefined,
			url: location.href,
			route,
			ts: Date.now(),
			context: stripContext(context),
		});
	} catch {
		// Collecting context must never throw into application code.
		return;
	}

	if (queue.length >= MAX_QUEUE) {
		flush();
	} else {
		scheduleFlush();
	}
}

function scheduleFlush() {
	if (flushTimer != null) return;
	flushTimer = setTimeout(flush, FLUSH_INTERVAL_MS);
}

function flush() {
	if (flushTimer != null) {
		clearTimeout(flushTimer);
		flushTimer = null;
	}
	if (!browser || sending || queue.length === 0) return;

	const batch = queue;
	queue = [];
	sending = true;

	post(serialize(batch))
		.catch(() => {
			// Drop on failure; never re-enqueue.
		})
		.finally(() => {
			sending = false;
			if (queue.length > 0) scheduleFlush();
		});
}

/**
 * Raw `fetch` (not the `api()` wrapper) so a failure here can't be reported
 * back through the logger. `keepalive` lets it survive a navigation. In
 * cross-origin mode it goes to the Server's address with the bearer header,
 * as `api()` does; the Server accepts a batch without one too.
 */
async function post(body: string): Promise<void> {
	const headers: Record<string, string> = { 'Content-Type': 'application/json' };
	const credential = isCrossOriginMode() ? await heldSessionCredential() : null;
	if (credential) headers.Authorization = `Bearer ${credential}`;
	await fetch(`${getApiBase()}${ENDPOINT}`, {
		method: 'POST',
		headers,
		body,
		keepalive: true,
	});
}

/**
 * The flush on hide or unload. Same origin it uses `sendBeacon`, which the
 * browser delivers after the page is gone and which carries the cookie. In
 * cross-origin mode a beacon would reach the Server anonymous, since it cannot
 * carry a header and a cross-site cookie is never sent, so it posts with
 * `keepalive` and the bearer instead. It skips the `sending` guard: an
 * in-flight flush holds other entries, and this is the last chance for these.
 */
function flushBeacon() {
	if (!browser || queue.length === 0) return;
	const batch = queue;
	queue = [];
	if (isCrossOriginMode()) {
		post(serialize(batch)).catch(() => {
			// Drop on failure; never re-enqueue.
		});
		return;
	}
	try {
		const blob = new Blob([serialize(batch)], { type: 'application/json' });
		navigator.sendBeacon(ENDPOINT, blob);
	} catch {
		// sendBeacon can throw on oversized payloads; drop quietly.
	}
}

/**
 * Replaces every media token in `text`. A media URL is a working key to the
 * library for hours, so one that ends up in an error or its context must not
 * reach the Server's logs. Applied to the serialized batch, so it covers the
 * page URL, messages, stacks and context alike.
 */
export function scrubMediaTokens(text: string): string {
	return text.replace(/([?&]token=)[^&\s"'#\\]+/g, '$1REDACTED');
}

function serialize(batch: QueuedEntry[]): string {
	return scrubMediaTokens(JSON.stringify({ entries: batch }));
}

function truncate(s: string): string {
	return s.length > MAX_TEXT_LEN ? `${s.slice(0, MAX_TEXT_LEN)}…` : s;
}

// `route` is promoted to a top-level field, so drop it from the merged context.
function stripContext(context?: LogContext): LogContext | undefined {
	if (!context) return undefined;
	const { route: _route, ...rest } = context;
	return Object.keys(rest).length > 0 ? rest : undefined;
}

function describe(err: unknown): { message: string; stack?: string } {
	if (err instanceof Error) {
		return { message: err.message || err.name, stack: err.stack };
	}
	if (typeof err === 'string') return { message: err };
	try {
		return { message: JSON.stringify(err) };
	} catch {
		return { message: String(err) };
	}
}

export const logger = {
	error(message: string, context?: LogContext) {
		enqueue('error', message, context);
	},
	warn(message: string, context?: LogContext) {
		enqueue('warn', message, context);
	},
	info(message: string, context?: LogContext) {
		enqueue('info', message, context);
	},
	/** Capture an arbitrary thrown value, extracting its message and stack. */
	captureError(err: unknown, context?: LogContext) {
		const { message, stack } = describe(err);
		enqueue('error', message, context, stack);
	},
};

/**
 * Registers global error listeners and flush-on-unload handlers. Call once,
 * from `hooks.client.ts`. Safe to call repeatedly (no-ops after the first).
 */
export function initClientLogging() {
	if (!browser || initialized) return;
	initialized = true;

	window.addEventListener('error', (event) => {
		logger.captureError(event.error ?? event.message, {
			source: 'window.onerror',
			filename: event.filename,
			line: event.lineno,
			column: event.colno,
		});
	});

	window.addEventListener('unhandledrejection', (event) => {
		logger.captureError(event.reason, { source: 'unhandledrejection' });
	});

	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'hidden') flushBeacon();
	});
	window.addEventListener('pagehide', flushBeacon);
}
