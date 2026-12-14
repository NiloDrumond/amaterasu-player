import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	Connectivity,
	createConnectivitySource,
	getConnectivity,
	type ConnectivitySource,
} from './connectivity.svelte';

function fakeSource(initial: boolean) {
	let listener: ((online: boolean) => void) | null = null;
	let unsubscribed = false;
	const source: ConnectivitySource = {
		isOnline: () => initial,
		subscribe(onChange) {
			listener = onChange;
			return () => {
				unsubscribed = true;
				listener = null;
			};
		},
	};
	return {
		source,
		push: (online: boolean) => listener?.(online),
		hasListener: () => listener !== null,
		wasUnsubscribed: () => unsubscribed,
	};
}

describe('Connectivity', () => {
	it('starts from the source current state', () => {
		const fake = fakeSource(false);
		expect(new Connectivity(fake.source).online).toBe(false);
	});

	it('flips when the source reports a change', () => {
		const fake = fakeSource(false);
		const connectivity = new Connectivity(fake.source);
		connectivity.start();

		fake.push(true);
		expect(connectivity.online).toBe(true);
		fake.push(false);
		expect(connectivity.online).toBe(false);
	});

	it('unsubscribes when the teardown runs', () => {
		const fake = fakeSource(true);
		const stop = new Connectivity(fake.source).start();
		expect(fake.hasListener()).toBe(true);

		stop();
		expect(fake.wasUnsubscribed()).toBe(true);
		expect(fake.hasListener()).toBe(false);
	});

	it('getConnectivity returns the same instance', () => {
		expect(getConnectivity()).toBe(getConnectivity());
	});
});

describe('Capacitor connectivity source', () => {
	type Status = { connected: boolean };
	const g = globalThis as unknown as { Capacitor?: unknown };

	function installPlugin(getStatus: () => Promise<Status>) {
		let handler: ((status: Status) => void) | null = null;
		const remove = vi.fn(async () => {});
		const plugin = {
			getStatus,
			addListener: vi.fn(async (_event: string, h: (status: Status) => void) => {
				handler = h;
				return { remove };
			}),
		};
		g.Capacitor = { Plugins: { Network: plugin } };
		return { plugin, remove, emit: (connected: boolean) => handler?.({ connected }) };
	}

	afterEach(() => {
		delete g.Capacitor;
		vi.restoreAllMocks();
	});

	it('falls back to the browser answer before getStatus resolves', () => {
		installPlugin(() => new Promise(() => {}));
		// No navigator under node, so the browser fallback reports online.
		expect(new Connectivity(createConnectivitySource()).online).toBe(true);
	});

	it('reflects the resolved status', async () => {
		installPlugin(async () => ({ connected: false }));
		const source = createConnectivitySource();
		await Promise.resolve();
		expect(source.isOnline()).toBe(false);
		expect(new Connectivity(source).online).toBe(false);
	});

	it('pushes a status that resolves after start() into the store', async () => {
		let resolve!: (status: Status) => void;
		installPlugin(() => new Promise<Status>((r) => (resolve = r)));
		const connectivity = new Connectivity(createConnectivitySource());
		connectivity.start();
		expect(connectivity.online).toBe(true);

		resolve({ connected: false });
		await vi.waitFor(() => expect(connectivity.online).toBe(false));
	});

	it('does not let a late status overwrite a newer change event', async () => {
		let resolve!: (status: Status) => void;
		const fake = installPlugin(() => new Promise<Status>((r) => (resolve = r)));
		const connectivity = new Connectivity(createConnectivitySource());
		connectivity.start();

		fake.emit(false);
		resolve({ connected: true });
		await new Promise((r) => setTimeout(r, 10));
		expect(connectivity.online).toBe(false);
	});

	it('updates on networkStatusChange', () => {
		const fake = installPlugin(async () => ({ connected: true }));
		const connectivity = new Connectivity(createConnectivitySource());
		connectivity.start();

		fake.emit(false);
		expect(connectivity.online).toBe(false);
		fake.emit(true);
		expect(connectivity.online).toBe(true);
	});

	it('removes the listener on teardown', async () => {
		const fake = installPlugin(async () => ({ connected: true }));
		const stop = new Connectivity(createConnectivitySource()).start();
		stop();
		await vi.waitFor(() => expect(fake.remove).toHaveBeenCalledOnce());
	});

	it('removes the listener on teardown when the shell hands back the handle directly', async () => {
		// The Android shell's injected plugin proxy returns `{ remove }` from
		// addListener synchronously; only the npm package wraps it in a promise.
		const fake = installPlugin(async () => ({ connected: true }));
		const handle = { remove: fake.remove };
		(fake.plugin as { addListener: unknown }).addListener = vi.fn(() => handle);
		const stop = new Connectivity(createConnectivitySource()).start();
		stop();
		await vi.waitFor(() => expect(fake.remove).toHaveBeenCalledOnce());
	});

	it('stays usable, without an unhandled rejection, when the plugin rejects', async () => {
		const unhandled = vi.fn();
		process.on('unhandledRejection', unhandled);
		try {
			const fake = installPlugin(async () => {
				throw new Error('no status');
			});
			fake.remove.mockRejectedValue(new Error('no remove'));
			const connectivity = new Connectivity(createConnectivitySource());
			const stop = connectivity.start();
			stop();
			await new Promise((resolve) => setTimeout(resolve, 10));

			expect(connectivity.online).toBe(true);
			fake.emit(false);
			expect(connectivity.online).toBe(false);
			expect(unhandled).not.toHaveBeenCalled();
		} finally {
			process.off('unhandledRejection', unhandled);
		}
	});
});
