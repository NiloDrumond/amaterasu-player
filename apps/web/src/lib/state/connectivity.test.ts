import { describe, expect, it } from 'vitest';
import { Connectivity, getConnectivity, type ConnectivitySource } from './connectivity.svelte';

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
