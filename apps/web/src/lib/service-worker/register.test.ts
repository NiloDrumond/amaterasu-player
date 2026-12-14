import { describe, expect, it, vi } from 'vitest';
import { registerServiceWorker } from './register';

function fakeContainer() {
	return { register: vi.fn(async () => ({}) as ServiceWorkerRegistration) };
}

describe('registerServiceWorker', () => {
	it('registers the service worker in the browser', () => {
		const container = fakeContainer();
		registerServiceWorker({ native: false, container, dev: false });
		expect(container.register).toHaveBeenCalledWith('/service-worker.js', { type: 'classic' });
	});

	it('does not register it in the app', () => {
		const container = fakeContainer();
		registerServiceWorker({ native: true, container, dev: false });
		expect(container.register).not.toHaveBeenCalled();
	});
});
