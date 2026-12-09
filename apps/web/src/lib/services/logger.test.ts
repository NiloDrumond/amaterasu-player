import { describe, expect, it } from 'vitest';
import { scrubMediaTokens } from './logger';

describe('scrubMediaTokens', () => {
	it('replaces a media token in a URL', () => {
		expect(scrubMediaTokens('https://m.example.com/api/tracks/a/stream?token=abc.123.X-y_z')).toBe(
			'https://m.example.com/api/tracks/a/stream?token=REDACTED',
		);
	});

	it('replaces it beside other query parameters, keeping them', () => {
		expect(scrubMediaTokens('/api/tracks/a/download?profile=original&token=abc&x=1')).toBe(
			'/api/tracks/a/download?profile=original&token=REDACTED&x=1',
		);
	});

	it('replaces every token in a serialized batch', () => {
		const batch = JSON.stringify({
			entries: [
				{ message: 'Playback failed', context: { src: '/api/tracks/a/stream?token=one' } },
				{
					message: 'Cover failed',
					url: 'https://localhost/',
					context: { src: '/api/covers/b.jpg?token=two' },
				},
			],
		});

		const scrubbed = scrubMediaTokens(batch);

		expect(scrubbed).not.toContain('one');
		expect(scrubbed).not.toContain('two');
		expect(JSON.parse(scrubbed).entries[1].context.src).toBe('/api/covers/b.jpg?token=REDACTED');
	});

	it('leaves text without a token alone', () => {
		const text = 'tokens are fine; /api/albums?page=2; mytoken=keep';
		expect(scrubMediaTokens(text)).toBe(text);
	});
});
