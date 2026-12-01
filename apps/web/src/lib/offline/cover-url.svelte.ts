import { getOfflineStorage } from './offline-storage';
import type { CoverSource } from './resolve-cover-url';
import { ShownCover } from './shown-cover';

/**
 * The URL to draw a cover from, local first, kept current as `getSource`
 * changes. Call during component init: the object URL of a stored cover is
 * revoked when the cover changes or the component goes.
 */
export function useCoverUrl(getSource: () => CoverSource | null): { readonly url: string | null } {
	const { store } = getOfflineStorage();
	let url = $state<string | null>(null);
	const shown = new ShownCover(store, (next) => (url = next));

	// Primitives, so a new track object on the same album does not resolve again.
	const key = $derived(getSource()?.key ?? null);
	const remoteUrl = $derived(getSource()?.remoteUrl ?? null);

	$effect(() => {
		void shown.show(key ? { key, remoteUrl } : null);
	});
	$effect(() => () => shown.clear());

	return {
		get url() {
			return url;
		},
	};
}
