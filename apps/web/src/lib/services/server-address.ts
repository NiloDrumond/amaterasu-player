/**
 * The **Server address**: where the app finds its Server, and everything
 * onboarding and "Change server" decide about it.
 *
 * Pure apart from its inputs: it takes `fetch`, the build's rules, and the
 * device settings store (`setDeviceSettingsStore`), and is told how to count
 * and clear what belongs to a Server rather than reaching for it.
 */
import { setApiBase } from '$lib/config';
import { serverAddress, setServerAddress, type StoredServerAddress } from './device-settings';

const SCHEME = /^[a-z][a-z\d+\-.]*:\/\//i;

/**
 * What the listener typed, as an address: surrounding whitespace and trailing
 * slashes dropped, `https://` added when there is no scheme. A path after the
 * host is kept, so a Server served under a sub-path works.
 */
export function normaliseAddress(input: string): string {
	const trimmed = input.trim().replace(/\/+$/, '');
	return SCHEME.test(trimmed) ? trimmed : `https://${trimmed}`;
}

/** What the build allows. Release builds refuse `http://`; dev builds accept it for a LAN Server. */
export interface BuildRules {
	allowHttp: boolean;
}

/**
 * The first Server release that ships P6a (cross-origin auth and
 * `GET /api/server`). No release tag contains P6a yet, and the Cargo version
 * the Server falls back to is 0.1.0, so this is the next minor after it.
 */
export const MINIMUM_SERVER_VERSION = '0.2.0';

/** How long the probe waits for an answer before calling the address unreachable. */
const PROBE_TIMEOUT_MS = 8_000;

/** Older than this, the Server lacks something the app needs, and the listener is warned. */
export interface TooOld {
	minimum: string;
	actual: string;
}

/** An address that answered as an Amaterasu Server. */
export interface CheckedServer {
	kind: 'server';
	address: string;
	instanceId: string;
	version: string;
	/** Set when the Server is older than the minimum. A warning: it can still be saved. */
	tooOld: TooOld | null;
}

export type CheckOutcome =
	/** `http://` in a release build: refused before asking. */
	| { kind: 'needs-https' }
	/**
	 * The request failed or timed out. A Server too old for `GET /api/server`
	 * usually lacks the app's origin in its CORS rules too, and a WebView reports
	 * that as a network error, so this may also be a Server that is too old.
	 */
	| { kind: 'unreachable' }
	/** Something answered, but not an Amaterasu Server: a 404, an HTML page, another product. */
	| { kind: 'not-amaterasu' }
	| CheckedServer;

export interface CheckOptions {
	fetch: typeof globalThis.fetch;
	rules: BuildRules;
}

/** Normalises what the listener typed, applies the scheme rule, then asks the address what it is. */
export async function checkAddress(input: string, options: CheckOptions): Promise<CheckOutcome> {
	const address = normaliseAddress(input);
	if (!options.rules.allowHttp && /^http:/i.test(address)) return { kind: 'needs-https' };
	const identity = await probe(`${address}/api/server`, options.fetch);
	if (identity === 'unreachable' || identity === 'not-amaterasu') return { kind: identity };
	const tooOld = isOlder(identity.version, MINIMUM_SERVER_VERSION)
		? { minimum: MINIMUM_SERVER_VERSION, actual: identity.version }
		: null;
	return { kind: 'server', address, ...identity, tooOld };
}

/**
 * `GET /api/server`, given up on after the timeout. The timer also settles the
 * race, so a `fetch` that ignores the abort cannot hold the check open.
 */
async function probe(
	url: string,
	fetch: typeof globalThis.fetch,
): Promise<{ instanceId: string; version: string } | 'unreachable' | 'not-amaterasu'> {
	const controller = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timedOut = new Promise<'unreachable'>((resolve) => {
		timer = setTimeout(() => {
			controller.abort();
			resolve('unreachable');
		}, PROBE_TIMEOUT_MS);
	});
	const answered = (async () => {
		let response: Response;
		try {
			response = await fetch(url, { signal: controller.signal, credentials: 'omit' });
		} catch {
			return 'unreachable' as const;
		}
		let body: unknown;
		try {
			body = await response.json();
		} catch {
			return 'not-amaterasu' as const;
		}
		return asIdentity(body) ?? ('not-amaterasu' as const);
	})();
	try {
		return await Promise.race([answered, timedOut]);
	} finally {
		clearTimeout(timer);
	}
}

/** The identity in a `GET /api/server` body, or null when it is not one. */
function asIdentity(body: unknown): { instanceId: string; version: string } | null {
	if (typeof body !== 'object' || body === null) return null;
	const { product, instanceId, version } = body as Record<string, unknown>;
	if (product !== 'amaterasu' || typeof instanceId !== 'string') return null;
	return { instanceId, version: typeof version === 'string' ? version : '' };
}

/** What belongs to the current Server, and goes when the app moves to a different one. */
export interface ServerData {
	countDownloads(): Promise<number>;
	countOutbox(): Promise<number>;
	clearDownloads(): Promise<void>;
	clearOutbox(): Promise<void>;
	forgetSessionCredential(): Promise<void>;
	forgetCachedAccount(): void;
	forgetPlayerQueue(): void;
}

/**
 * Sets the API base from the saved address, before the first load runs. With
 * none saved it stays empty: same origin, as the browser deployment wants.
 */
export async function bootServerAddress(): Promise<void> {
	const stored = await serverAddress();
	if (stored) setApiBase(stored.address);
}

export type ChooseResult =
	| { kind: 'saved' }
	/**
	 * A different Server: nothing has changed yet. `confirm()` clears what the
	 * counts describe and then saves; not calling it is cancelling.
	 */
	| { kind: 'confirm'; downloads: number; outbox: number; confirm: () => Promise<void> };

/**
 * Saves a checked Server as the one to use: with no address saved yet (onboarding),
 * or for another address of the same Server, at once. For a different Server it
 * asks first, since the Downloads and the Outbox mean nothing there.
 */
export async function chooseServer(server: CheckedServer, data: ServerData): Promise<ChooseResult> {
	const next = { address: server.address, instanceId: server.instanceId };
	const current = await serverAddress();
	if (current === null || current.instanceId === next.instanceId) {
		await save(next);
		return { kind: 'saved' };
	}
	const [downloads, outbox] = await Promise.all([data.countDownloads(), data.countOutbox()]);
	return {
		kind: 'confirm',
		downloads,
		outbox,
		async confirm() {
			// In this order, and the address last: a clear that throws leaves the
			// old address in place, so the switch can be tried again.
			await data.clearDownloads();
			await data.clearOutbox();
			await data.forgetSessionCredential();
			data.forgetCachedAccount();
			data.forgetPlayerQueue();
			await save(next);
		},
	};
}

async function save(next: StoredServerAddress): Promise<void> {
	await setServerAddress(next);
	setApiBase(next.address);
}

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * Whether `version` is older than `minimum`, as semver with build metadata
 * ignored. A pre-release orders before its release. A version that does not
 * parse is never older: there is nothing to warn about with confidence.
 */
function isOlder(version: string, minimum: string): boolean {
	const a = SEMVER.exec(version.trim());
	const b = SEMVER.exec(minimum);
	if (!a || !b) return false;
	for (let i = 1; i <= 3; i++) {
		const diff = Number(a[i]) - Number(b[i]);
		if (diff !== 0) return diff < 0;
	}
	// Same core: only a pre-release of the minimum is older than it.
	return a[4] !== undefined && b[4] === undefined;
}
