import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getApiBase, setApiBase } from '$lib/config';
import { serverAddress, setDeviceSettingsStore, type DeviceSettingsStore } from './device-settings';
import {
	bootServerAddress,
	checkAddress,
	chooseServer,
	type CheckedServer,
	type ServerData,
	normaliseAddress,
	type BuildRules,
} from './server-address';

const RELEASE: BuildRules = { allowHttp: false };
const DEV: BuildRules = { allowHttp: true };
const INSTANCE = '7d1c6f0e-2b7a-4c39-9a51-3f0f2c1d9e88';

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' },
	});
}

/** A fake `fetch` that answers as an Amaterasu Server of `version`, recording each URL. */
function amaterasu(version = '0.2.0', instanceId = INSTANCE) {
	return vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
		json({ product: 'amaterasu', instanceId, version }),
	);
}

describe('normalising', () => {
	it('adds https:// to a bare host', () => {
		expect(normaliseAddress('music.example.com')).toBe('https://music.example.com');
	});

	it('drops a trailing slash and surrounding whitespace', () => {
		expect(normaliseAddress('  https://music.example.com/ ')).toBe('https://music.example.com');
	});

	it('keeps a path after the host', () => {
		expect(normaliseAddress('example.com/amaterasu/')).toBe('https://example.com/amaterasu');
	});
});

describe('the scheme rule', () => {
	it('refuses http:// in a release build, without asking', async () => {
		const fetch = amaterasu();
		expect(await checkAddress('http://192.168.1.10:3000', { fetch, rules: RELEASE })).toEqual({
			kind: 'needs-https',
		});
		expect(fetch).not.toHaveBeenCalled();
	});

	it('accepts http:// in a dev build', async () => {
		const fetch = amaterasu();
		const outcome = await checkAddress('http://192.168.1.10:3000/', { fetch, rules: DEV });
		expect(outcome).toMatchObject({ kind: 'server', address: 'http://192.168.1.10:3000' });
		expect(fetch).toHaveBeenCalledWith('http://192.168.1.10:3000/api/server', expect.anything());
	});

	it('accepts https:// in a release build', async () => {
		const outcome = await checkAddress('music.example.com', { fetch: amaterasu(), rules: RELEASE });
		expect(outcome).toMatchObject({ kind: 'server', address: 'https://music.example.com' });
	});
});

describe('the probe', () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	const check = (fetch: typeof globalThis.fetch) =>
		checkAddress('music.example.com', { fetch, rules: RELEASE });

	it("gives an Amaterasu Server's instanceId and version", async () => {
		expect(await check(amaterasu('1.4.2'))).toEqual({
			kind: 'server',
			address: 'https://music.example.com',
			instanceId: INSTANCE,
			version: '1.4.2',
			tooOld: null,
		});
	});

	it('gives unreachable when fetch throws', async () => {
		const fetch = vi.fn(async () => {
			throw new TypeError('Failed to fetch');
		});
		expect(await check(fetch)).toEqual({ kind: 'unreachable' });
	});

	it('gives unreachable when nothing answers in time', async () => {
		vi.useFakeTimers();
		// Never answers, and ignores the abort signal too.
		const fetch = vi.fn(() => new Promise<Response>(() => {}));
		const outcome = check(fetch);
		await vi.advanceTimersByTimeAsync(10_000);
		expect(await outcome).toEqual({ kind: 'unreachable' });
	});

	it('gives not-amaterasu for a 404', async () => {
		expect(await check(async () => new Response('Not Found', { status: 404 }))).toEqual({
			kind: 'not-amaterasu',
		});
	});

	it('gives not-amaterasu for an HTML page', async () => {
		const page = async () =>
			new Response('<!doctype html><title>Hi</title>', {
				headers: { 'content-type': 'text/html' },
			});
		expect(await check(page)).toEqual({ kind: 'not-amaterasu' });
	});

	it('gives not-amaterasu for JSON with another product', async () => {
		const other = async () => json({ product: 'jellyfin', instanceId: INSTANCE, version: '1.0.0' });
		expect(await check(other)).toEqual({ kind: 'not-amaterasu' });
	});
});

describe('the version', () => {
	const tooOldFor = async (version: string) => {
		const outcome = await checkAddress('music.example.com', {
			fetch: amaterasu(version),
			rules: RELEASE,
		});
		if (outcome.kind !== 'server') throw new Error(`not a server: ${outcome.kind}`);
		return outcome.tooOld;
	};

	it('warns, naming both versions, when older than the minimum', async () => {
		expect(await tooOldFor('0.1.9')).toEqual({ minimum: '0.2.0', actual: '0.1.9' });
	});

	it('warns for a branch build of the previous release, whatever its build metadata', async () => {
		expect(await tooOldFor('0.1.0+abc1234')).toEqual({
			minimum: '0.2.0',
			actual: '0.1.0+abc1234',
		});
	});

	it('does not warn when equal to the minimum', async () => {
		expect(await tooOldFor('0.2.0')).toBeNull();
	});

	it('does not warn when newer, by any part', async () => {
		expect(await tooOldFor('0.2.1')).toBeNull();
		expect(await tooOldFor('0.10.0')).toBeNull();
		expect(await tooOldFor('1.0.0')).toBeNull();
	});

	it('warns for a pre-release of the minimum, which semver orders before it', async () => {
		expect(await tooOldFor('0.2.0-rc.1')).toEqual({ minimum: '0.2.0', actual: '0.2.0-rc.1' });
	});

	it('ignores build metadata when comparing', async () => {
		expect(await tooOldFor('0.2.0+deadbeef')).toBeNull();
	});

	it('does not warn for a version it cannot parse', async () => {
		expect(await tooOldFor('nightly')).toBeNull();
		expect(await tooOldFor('')).toBeNull();
	});
});

/** A device settings store over a plain `Map`, standing in for preferences or local storage. */
function memorySettings(): DeviceSettingsStore & { entries: Map<string, string> } {
	const entries = new Map<string, string>();
	return {
		entries,
		get: async (key) => entries.get(key) ?? null,
		set: async (key, value) => void entries.set(key, value),
		remove: async (key) => void entries.delete(key),
	};
}

function checked(address: string, instanceId = INSTANCE): CheckedServer {
	return { kind: 'server', address, instanceId, version: '0.2.0', tooOld: null };
}

describe('saving', () => {
	let settings: ReturnType<typeof memorySettings>;
	beforeEach(() => {
		settings = memorySettings();
		setDeviceSettingsStore(settings);
		setApiBase('');
	});

	it('stores the instanceId with the address, and uses it as the API base', async () => {
		expect(await chooseServer(checked('https://music.example.com'), {} as never)).toEqual({
			kind: 'saved',
		});
		expect(await serverAddress()).toEqual({
			address: 'https://music.example.com',
			instanceId: INSTANCE,
		});
		expect(getApiBase()).toBe('https://music.example.com');
	});

	it('survives a restart: a fresh start reads it back from the store', async () => {
		await chooseServer(checked('https://music.example.com'), {} as never);
		setDeviceSettingsStore(settings);
		expect(await serverAddress()).toEqual({
			address: 'https://music.example.com',
			instanceId: INSTANCE,
		});
	});

	it('is none until one is saved, or when what is stored is not an address', async () => {
		expect(await serverAddress()).toBeNull();
		settings.entries.set('server-address', 'not json');
		setDeviceSettingsStore(settings);
		expect(await serverAddress()).toBeNull();
	});
});

const OTHER_INSTANCE = 'c2a4e7b9-1d3f-4e8a-b6c0-9f2e5d7a1b34';

/**
 * What belongs to the old Server, as a fake that logs each clear and counts
 * 3 Downloads and 2 Outbox entries. `failing` names a clear that throws.
 */
function serverData(log: string[], failing?: keyof ServerData): ServerData {
	const step = (name: keyof ServerData) => () => {
		log.push(name);
		if (name === failing) throw new Error(`${name} failed`);
	};
	return {
		countDownloads: async () => 3,
		countOutbox: async () => 2,
		clearDownloads: async () => step('clearDownloads')(),
		clearOutbox: async () => step('clearOutbox')(),
		forgetSessionCredential: async () => step('forgetSessionCredential')(),
		forgetCachedAccount: step('forgetCachedAccount'),
		forgetPlayerQueue: step('forgetPlayerQueue'),
	};
}

describe('changing server', () => {
	const OLD = { address: 'http://192.168.1.10:3000', instanceId: INSTANCE };
	let settings: ReturnType<typeof memorySettings>;
	let log: string[];

	beforeEach(async () => {
		settings = memorySettings();
		// The address saved before this session, logged when written from now on.
		settings.entries.set('server-address', JSON.stringify(OLD));
		const set = settings.set;
		settings.set = async (key, value) => {
			log.push(`store ${JSON.parse(value).address}`);
			await set(key, value);
		};
		setDeviceSettingsStore(settings);
		setApiBase(OLD.address);
		log = [];
	});

	it('to the same Server at a new address replaces the address and clears nothing', async () => {
		const result = await chooseServer(checked('https://music.example.com'), serverData(log));
		expect(result).toEqual({ kind: 'saved' });
		expect(log).toEqual(['store https://music.example.com']);
		expect(await serverAddress()).toEqual({
			address: 'https://music.example.com',
			instanceId: INSTANCE,
		});
		expect(getApiBase()).toBe('https://music.example.com');
	});

	it('to a different Server asks first with the counts, and changes nothing before', async () => {
		const result = await chooseServer(
			checked('https://other.example.com', OTHER_INSTANCE),
			serverData(log),
		);
		expect(result).toMatchObject({ kind: 'confirm', downloads: 3, outbox: 2 });
		expect(log).toEqual([]);
		setDeviceSettingsStore(settings);
		expect(await serverAddress()).toEqual(OLD);
		expect(getApiBase()).toBe(OLD.address);
	});

	it('to a different Server, confirmed, clears everything in order and stores the address last', async () => {
		const result = await chooseServer(
			checked('https://other.example.com', OTHER_INSTANCE),
			serverData(log),
		);
		if (result.kind !== 'confirm') throw new Error('expected a confirmation');
		await result.confirm();
		expect(log).toEqual([
			'clearDownloads',
			'clearOutbox',
			'forgetSessionCredential',
			'forgetCachedAccount',
			'forgetPlayerQueue',
			'store https://other.example.com',
		]);
		setDeviceSettingsStore(settings);
		expect(await serverAddress()).toEqual({
			address: 'https://other.example.com',
			instanceId: OTHER_INSTANCE,
		});
		expect(getApiBase()).toBe('https://other.example.com');
	});

	it('keeps the old address when a clear fails part-way, so the switch can be tried again', async () => {
		const result = await chooseServer(
			checked('https://other.example.com', OTHER_INSTANCE),
			serverData(log, 'clearOutbox'),
		);
		if (result.kind !== 'confirm') throw new Error('expected a confirmation');
		await expect(result.confirm()).rejects.toThrow('clearOutbox failed');
		expect(log).toEqual(['clearDownloads', 'clearOutbox']);
		setDeviceSettingsStore(settings);
		expect(await serverAddress()).toEqual(OLD);
		expect(getApiBase()).toBe(OLD.address);
	});
});

describe('booting', () => {
	beforeEach(() => setApiBase(''));

	it('uses the saved address as the API base', async () => {
		const settings = memorySettings();
		settings.entries.set(
			'server-address',
			JSON.stringify({ address: 'https://music.example.com', instanceId: INSTANCE }),
		);
		setDeviceSettingsStore(settings);
		await bootServerAddress();
		expect(getApiBase()).toBe('https://music.example.com');
	});

	it('keeps an empty API base when none is saved, as the browser deployment has', async () => {
		setDeviceSettingsStore(memorySettings());
		await bootServerAddress();
		expect(getApiBase()).toBe('');
	});
});
