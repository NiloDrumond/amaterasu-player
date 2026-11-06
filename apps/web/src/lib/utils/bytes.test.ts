import { describe, expect, it } from 'vitest';
import { formatBytes } from './bytes';

describe('formatBytes', () => {
	it('shows small sizes in whole bytes', () => {
		expect(formatBytes(0)).toBe('0 B');
		expect(formatBytes(999)).toBe('999 B');
	});

	it('shows whole kilobytes and megabytes', () => {
		expect(formatBytes(1_500)).toBe('2 KB');
		expect(formatBytes(34_400_000)).toBe('34 MB');
	});

	it('keeps one decimal for gigabytes', () => {
		expect(formatBytes(1_260_000_000)).toBe('1.3 GB');
	});

	it('moves up a unit when rounding reaches the next one', () => {
		expect(formatBytes(999_900)).toBe('1 MB');
	});
});
