import { describe, expect, it } from 'vitest';
import { classifyTransferError } from './capacitor-blob-store';

/** A rejection as the native bridge builds it: `message`, `code`, and the plugin's `data`. */
function rejection(code: string, data: Record<string, unknown> = {}) {
	return Object.assign(new Error(String(data.message ?? '')), { code, data: { code, ...data } });
}

describe('classifyTransferError', () => {
	it('reads an HTTP error as its status', () => {
		const error = rejection('OS-PLUG-FLTR-0010', { message: 'Not Found', httpStatus: 404 });
		expect(classifyTransferError(error)).toEqual({ kind: 'http', status: 404 });
	});

	it('reads a 503 as its status, so the queue retries it', () => {
		const error = rejection('OS-PLUG-FLTR-0010', { httpStatus: 503 });
		expect(classifyTransferError(error)).toEqual({ kind: 'http', status: 503 });
	});

	it('reads a 304 as its status', () => {
		const error = rejection('OS-PLUG-FLTR-0009', { httpStatus: 304 });
		expect(classifyTransferError(error)).toEqual({ kind: 'http', status: 304 });
	});

	it('reads a connection failure as a network failure', () => {
		const error = rejection('OS-PLUG-FLTR-0008', { message: 'Failed to connect to server.' });
		expect(classifyTransferError(error)).toEqual({ kind: 'network' });
	});

	it('reads a full disk as a storage failure', () => {
		const error = rejection('OS-PLUG-FLTR-0011', {
			message:
				'The operation failed with an error - write failed: ENOSPC (No space left on device)',
			exception: 'write failed: ENOSPC (No space left on device)',
		});
		expect(classifyTransferError(error)).toEqual({ kind: 'storage' });
	});

	it('reads an error it cannot tell apart as a network failure', () => {
		const error = rejection('OS-PLUG-FLTR-0011', {
			message: 'The operation failed with an error - timeout',
		});
		expect(classifyTransferError(error)).toEqual({ kind: 'network' });
	});

	it('reads something that is not a plugin error at all as a network failure', () => {
		expect(classifyTransferError(undefined)).toEqual({ kind: 'network' });
		expect(classifyTransferError(new TypeError('boom'))).toEqual({ kind: 'network' });
	});
});
