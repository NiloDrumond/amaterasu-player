import { beforeEach, describe, expect, it } from 'vitest';
import { getApiBase, mediaUrl, setApiBase, setMediaTokenSource } from './config';

describe('getApiBase', () => {
	beforeEach(() => setApiBase(''));

	it('defaults to the empty string, meaning same origin', () => {
		expect(getApiBase()).toBe('');
	});

	it('returns what was set', () => {
		setApiBase('https://music.example.com');
		expect(getApiBase()).toBe('https://music.example.com');
	});

	it('strips a trailing slash so joining never doubles up', () => {
		// A person typing their server address will include the slash.
		setApiBase('https://music.example.com/');
		expect(getApiBase()).toBe('https://music.example.com');
	});

	it('trims whitespace and strips any number of trailing slashes', () => {
		setApiBase('  https://music.example.com//  ');
		expect(getApiBase()).toBe('https://music.example.com');
	});
});

describe('mediaUrl', () => {
	beforeEach(() => setApiBase(''));

	it('returns a root-relative path unchanged when the base is empty', () => {
		expect(mediaUrl('/api/covers/abc.jpg')).toBe('/api/covers/abc.jpg');
	});

	it('prefixes a root-relative path with the base', () => {
		setApiBase('https://music.example.com');
		expect(mediaUrl('/api/covers/abc.jpg')).toBe('https://music.example.com/api/covers/abc.jpg');
	});

	it('does not double the slash when the base had a trailing one', () => {
		setApiBase('https://music.example.com/');
		expect(mediaUrl('/api/covers/abc.jpg')).toBe('https://music.example.com/api/covers/abc.jpg');
	});

	it('passes an absolute http URL through untouched', () => {
		// The admin MusicBrainz suggestion list renders Cover Art Archive URLs,
		// which are already absolute and must not be prefixed.
		setApiBase('https://music.example.com');
		const external = 'https://coverartarchive.org/release/abc/front-250.jpg';
		expect(mediaUrl(external)).toBe(external);
	});

	it('passes a protocol-relative URL through untouched', () => {
		setApiBase('https://music.example.com');
		expect(mediaUrl('//coverartarchive.org/a.jpg')).toBe('//coverartarchive.org/a.jpg');
	});

	it('passes a data URL through untouched', () => {
		setApiBase('https://music.example.com');
		expect(mediaUrl('data:image/png;base64,iVBOR')).toBe('data:image/png;base64,iVBOR');
	});

	it('returns undefined for null or undefined so <img src> makes no request', () => {
		expect(mediaUrl(null)).toBeUndefined();
		expect(mediaUrl(undefined)).toBeUndefined();
	});
});

describe('mediaUrl with a media token', () => {
	const BASE = 'https://music.example.com';
	beforeEach(() => {
		setApiBase('');
		setMediaTokenSource(() => 't0k3n');
	});

	it('adds no token when the base is empty, even with one held', () => {
		// The web deployment: same URLs, same ETags and caches.
		expect(mediaUrl('/api/tracks/abc/stream')).toBe('/api/tracks/abc/stream');
		expect(mediaUrl('/api/covers/abc.jpg')).toBe('/api/covers/abc.jpg');
	});

	it('adds the token to stream, download and cover paths when the base is set', () => {
		setApiBase(BASE);
		expect(mediaUrl('/api/tracks/abc/stream')).toBe(`${BASE}/api/tracks/abc/stream?token=t0k3n`);
		expect(mediaUrl('/api/tracks/abc/download')).toBe(
			`${BASE}/api/tracks/abc/download?token=t0k3n`,
		);
		expect(mediaUrl('/api/covers/ab/cd.jpg')).toBe(`${BASE}/api/covers/ab/cd.jpg?token=t0k3n`);
	});

	it('joins with & when the path already has a query', () => {
		setApiBase(BASE);
		expect(mediaUrl('/api/tracks/abc/download?profile=original')).toBe(
			`${BASE}/api/tracks/abc/download?profile=original&token=t0k3n`,
		);
	});

	it('adds no token to other API paths', () => {
		setApiBase(BASE);
		expect(mediaUrl('/api/tracks/abc')).toBe(`${BASE}/api/tracks/abc`);
		expect(mediaUrl('/api/albums/abc')).toBe(`${BASE}/api/albums/abc`);
	});

	it('adds no token to absolute, protocol-relative and data URLs', () => {
		setApiBase(BASE);
		const external = 'https://coverartarchive.org/release/abc/front-250.jpg';
		expect(mediaUrl(external)).toBe(external);
		expect(mediaUrl('//coverartarchive.org/a.jpg')).toBe('//coverartarchive.org/a.jpg');
		expect(mediaUrl('data:image/png;base64,iVBOR')).toBe('data:image/png;base64,iVBOR');
	});

	it('adds no token when none is held', () => {
		setApiBase(BASE);
		setMediaTokenSource(() => null);
		expect(mediaUrl('/api/tracks/abc/stream')).toBe(`${BASE}/api/tracks/abc/stream`);
	});

	it('encodes the token for the query', () => {
		setApiBase(BASE);
		setMediaTokenSource(() => 'a+b/c=');
		expect(mediaUrl('/api/covers/x.jpg')).toBe(`${BASE}/api/covers/x.jpg?token=a%2Bb%2Fc%3D`);
	});
});
