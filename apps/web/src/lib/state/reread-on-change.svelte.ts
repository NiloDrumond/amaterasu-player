import { getDownloads } from './downloads.svelte';

/**
 * Reads the offline store now and again each time `downloads.changes` moves, or
 * any state `read` uses before its first `await` changes. Only the newest read
 * reports: one overtaken by a later read is dropped, so an older answer never
 * lands over a newer one.
 *
 * Call it while a component initializes, as with `$effect`.
 */
export function rereadOnChange<T>(
	read: () => Promise<T>,
	onRead: (value: T) => void,
	onFail: (error: unknown) => void,
): void {
	const downloads = getDownloads();
	$effect(() => {
		void downloads.changes;
		let superseded = false;
		read().then(
			(value) => {
				if (!superseded) onRead(value);
			},
			(error: unknown) => {
				if (!superseded) onFail(error);
			},
		);
		return () => {
			superseded = true;
		};
	});
}
