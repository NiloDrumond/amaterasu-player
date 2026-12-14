import { describe, expect, it, vi } from 'vitest';
import { handleBackButton } from './back-button';

function fakeDevice() {
	return { back: vi.fn(), exitApp: vi.fn(async () => {}) };
}

describe('handleBackButton', () => {
	it('goes back a page when there is one', () => {
		const device = fakeDevice();
		handleBackButton({ canGoBack: true }, device);
		expect(device.back).toHaveBeenCalledOnce();
		expect(device.exitApp).not.toHaveBeenCalled();
	});

	it('leaves the app from the first page', () => {
		const device = fakeDevice();
		handleBackButton({ canGoBack: false }, device);
		expect(device.exitApp).toHaveBeenCalledOnce();
		expect(device.back).not.toHaveBeenCalled();
	});
});
