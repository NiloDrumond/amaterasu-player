import { describe, expect, it } from 'vitest';
import { classifyGuardResult } from './auth-guard';

describe('classifyGuardResult', () => {
	it('treats 401 as a login redirect', () => {
		expect(classifyGuardResult(401)).toBe('login');
	});
	it('treats a null status as offline', () => {
		expect(classifyGuardResult(null)).toBe('offline');
	});
	it('treats 429 as an error, not a logout', () => {
		expect(classifyGuardResult(429)).toBe('error');
	});
	it('treats 500 as an error', () => {
		expect(classifyGuardResult(500)).toBe('error');
	});
	it('treats 200 as authenticated', () => {
		expect(classifyGuardResult(200)).toBe('authenticated');
	});
});
