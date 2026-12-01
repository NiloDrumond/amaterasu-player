import type { OfflineStore } from './offline-store';
import { resolveCoverUrl, type CoverSource } from './resolve-cover-url';

/**
 * One place a cover is drawn: resolves each cover asked for and owns the object
 * URL of a stored one, revoking it once it is replaced or no longer shown. The
 * old URL is revoked only after the new one is handed over, so the image does
 * not blank between covers.
 */
export class ShownCover {
	#store: Pick<OfflineStore, 'getCover'>;
	#onChange: (url: string | null) => void;
	#local: string | null = null;
	#request = 0;

	constructor(store: Pick<OfflineStore, 'getCover'>, onChange: (url: string | null) => void) {
		this.#store = store;
		this.#onChange = onChange;
	}

	async show(source: CoverSource | null): Promise<void> {
		const request = ++this.#request;
		const resolved = source ? await resolveCoverUrl(source, this.#store) : null;
		if (request !== this.#request) {
			// Superseded while resolving: never shown, so nothing else will revoke it.
			if (resolved?.isLocal) URL.revokeObjectURL(resolved.url);
			return;
		}
		const previous = this.#local;
		this.#local = resolved?.isLocal ? resolved.url : null;
		this.#onChange(resolved?.url ?? null);
		if (previous) URL.revokeObjectURL(previous);
	}

	clear(): void {
		this.#request++;
		const previous = this.#local;
		this.#local = null;
		this.#onChange(null);
		if (previous) URL.revokeObjectURL(previous);
	}
}
