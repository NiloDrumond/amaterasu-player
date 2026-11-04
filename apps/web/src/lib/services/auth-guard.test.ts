import { describe, expect, it } from 'vitest';
import { classifyGuardResult, resolveSession } from './auth-guard';
import { makeUser } from './auth-test-support';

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

const server = makeUser({ name: 'Server' });
const cached = makeUser({ name: 'Cached' });

describe('resolveSession', () => {
	it('online and authenticated is fresh, and the server answer beats the cache', () => {
		expect(resolveSession(200, server, cached)).toEqual({
			kind: 'authenticated',
			user: server,
			stale: false,
		});
	});
	it('offline with a cached profile authenticates as stale', () => {
		expect(resolveSession(null, null, cached)).toEqual({
			kind: 'authenticated',
			user: cached,
			stale: true,
		});
	});
	it('offline with no cached profile stays offline', () => {
		expect(resolveSession(null, null, null)).toEqual({ kind: 'offline' });
	});
	it('a 401 resolves to login even with a cached profile', () => {
		expect(resolveSession(401, null, cached)).toEqual({ kind: 'login' });
	});
	it('a 500 resolves to error even with a cached profile', () => {
		expect(resolveSession(500, null, cached)).toEqual({ kind: 'error' });
	});
	it('a success with no user resolves to error', () => {
		expect(resolveSession(200, null, cached)).toEqual({ kind: 'error' });
	});
});
