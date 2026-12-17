import { describe, expect, it } from 'vitest';
import { classifyGuardResult, classifyPageFailure, resolveSession } from './auth-guard';
import { makeUser } from './auth-test-support';

describe('classifyGuardResult', () => {
	it('treats 401 as a login redirect', () => {
		expect(classifyGuardResult(401)).toBe('login');
	});
	it('treats a null status as offline', () => {
		expect(classifyGuardResult(null)).toBe('offline');
	});
	it.each([502, 503, 504])('treats a gateway %i as offline', (status) => {
		expect(classifyGuardResult(status)).toBe('offline');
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
	it.each([502, 503, 504])('a gateway %i with a cached profile is stale', (status) => {
		expect(resolveSession(status, null, cached)).toEqual({
			kind: 'authenticated',
			user: cached,
			stale: true,
		});
	});
	it.each([502, 503, 504])('a gateway %i with no cached profile is offline', (status) => {
		expect(resolveSession(status, null, null)).toEqual({ kind: 'offline' });
	});
	it('a 500 with a cached profile stays an error', () => {
		expect(resolveSession(500, null, cached)).toEqual({ kind: 'error' });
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

describe('classifyPageFailure', () => {
	it('a null status gives the offline error', () => {
		expect(classifyPageFailure(null, 'Network error')).toEqual([
			503,
			{ message: "You're offline", offline: true },
		]);
	});
	it.each([502, 503, 504])('a gateway %i gives the offline error', (status) => {
		expect(classifyPageFailure(status, 'Bad Gateway')).toEqual([
			503,
			{ message: "You're offline", offline: true },
		]);
	});
	it('a 404 keeps the message it was given', () => {
		expect(classifyPageFailure(404, 'Album not found')).toEqual([
			404,
			{ message: 'Album not found' },
		]);
	});
	it('a 500 stays a 500 with its message', () => {
		expect(classifyPageFailure(500, 'Database error')).toEqual([
			500,
			{ message: 'Database error' },
		]);
	});
	it('a 429 stays a 429, not a generic 500', () => {
		expect(classifyPageFailure(429, 'Too many requests')).toEqual([
			429,
			{ message: 'Too many requests' },
		]);
	});
	it('a status that is not an error falls back to 500', () => {
		expect(classifyPageFailure(200, 'Empty response')).toEqual([
			500,
			{ message: 'Empty response' },
		]);
	});
	it('a failure with no message still has text', () => {
		expect(classifyPageFailure(500, null)).toEqual([500, { message: 'Something went wrong.' }]);
	});
	it('a null message on a 404 keeps the status', () => {
		expect(classifyPageFailure(404, null)).toEqual([404, { message: 'Something went wrong.' }]);
	});
	it('an outage with no message is still offline', () => {
		expect(classifyPageFailure(null, null)).toEqual([
			503,
			{ message: "You're offline", offline: true },
		]);
	});
});
