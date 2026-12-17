/**
 * Which server the app talks to.
 *
 * Empty means same origin, which is always correct for the self-hosted web
 * deployment where nginx serves the bundle and proxies `/api` to the Rust
 * server. It is a runtime value rather than a build-time environment variable
 * because the only consumer of a non-empty base is the packaged Android app,
 * where the value is whatever address the user enters — unknown at build time.
 */
let apiBase = '';

export function getApiBase(): string {
	return apiBase;
}

/**
 * Cross-origin mode: the bundle talks to a Server on another origin, as the
 * packaged app does. The session then travels as a bearer header, because a
 * cross-site cookie is never sent. Off in the web deployment.
 */
export function isCrossOriginMode(): boolean {
	return apiBase !== '';
}

export function setApiBase(base: string): void {
	// Normalise here rather than at every join site, so callers can
	// concatenate without thinking about it.
	apiBase = base.trim().replace(/\/+$/, '');
}

/** Already-resolved URLs: absolute, protocol-relative, or inline data. */
const ABSOLUTE = /^(?:[a-z][a-z\d+\-.]*:|\/\/)/i;

/**
 * The Server's media paths, which `<audio>` and `<img>` fetch by themselves
 * and so cannot send a bearer header: a track's stream and download, and a
 * cover. Only these take a media token.
 */
const MEDIA_PATH = /^\/api\/(?:tracks\/[^/?#]+\/(?:stream|download)|covers\/[^?#]+)(?:[?#]|$)/;

/** Answers the media token to use right now, or null when none is held. */
let mediaTokenSource: () => string | null = () => null;

/**
 * Where `mediaUrl()` reads the current media token from. The token holder
 * sets this; it stays synchronous so every call site keeps working unchanged.
 */
export function setMediaTokenSource(source: () => string | null): void {
	mediaTokenSource = source;
}

function withMediaToken(path: string): string {
	if (!isCrossOriginMode() || !MEDIA_PATH.test(path)) return path;
	const token = mediaTokenSource();
	if (!token) return path;
	return `${path}${path.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
}

/**
 * Resolve a URL the API emitted (or that we built against it) into one the
 * browser can fetch.
 *
 * The Rust server emits origin-relative paths like `/api/covers/<path>`, which
 * is correct: the same instance legitimately answers on a LAN IP and on a
 * domain, so it cannot know its own public address. Resolving them is the
 * client's job, because only the client knows which origin it asked.
 *
 * In cross-origin mode a stream, download or cover path also gets the current
 * media token, since the element that fetches it cannot send a header.
 */
export function mediaUrl(path: string): string;
export function mediaUrl(path: string | null | undefined): string | undefined;
export function mediaUrl(path: string | null | undefined): string | undefined {
	if (path === null || path === undefined) return undefined;
	if (ABSOLUTE.test(path)) return path;
	return `${apiBase}${withMediaToken(path)}`;
}
