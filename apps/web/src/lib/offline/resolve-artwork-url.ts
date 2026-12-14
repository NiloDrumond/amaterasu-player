import { mediaUrl } from '$lib/config';
import type { OfflineStore } from './offline-store';
import type { CoverSource } from './resolve-cover-url';

/**
 * The artwork URL to hand the native media session: the stored cover as a
 * `data:` URL when it is on the device, the server's URL otherwise, and `null`
 * when there is neither.
 *
 * Not an object URL, as `resolveCoverUrl` gives: the plugin loads artwork
 * natively, and only the WebView can read a `blob:` URL. The plugin decodes a
 * `;base64,` URL itself and fetches an `http(s)` one; it cannot read `file:`.
 *
 * Never rejects. A store that cannot be read resolves remote.
 */
export async function resolveArtworkUrl(
	source: CoverSource,
	store: Pick<OfflineStore, 'getCover'>,
): Promise<string | null> {
	try {
		const blob = await store.getCover(source.key);
		if (blob) return await toDataUrl(blob);
	} catch {
		// Fall through to the server's cover.
	}
	return source.remoteUrl ? mediaUrl(source.remoteUrl) : null;
}

// Android decodes the bytes whatever the type says; this only has to be an image.
const FALLBACK_TYPE = 'image/jpeg';
// Below the engine's argument limit for `String.fromCharCode(...chunk)`.
const CHUNK = 0x8000;

async function toDataUrl(blob: Blob): Promise<string> {
	const bytes = new Uint8Array(await blob.arrayBuffer());
	let binary = '';
	for (let i = 0; i < bytes.length; i += CHUNK) {
		binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
	}
	return `data:${blob.type || FALLBACK_TYPE};base64,${btoa(binary)}`;
}
