/**
 * Where to send someone after they sign in.
 *
 * Only same-site paths are allowed. A value starting with `//` is a
 * protocol-relative URL that the browser treats as another origin, so it must
 * be rejected even though it starts with a slash. The value reaches us from
 * the auth guards' `?redirectTo=`, which anyone can put in a crafted link.
 *
 * The URL parser also strips tab/CR/LF and treats `\` as `/`, so `/\evil.example`
 * or `/<TAB>/evil.example` resolve to another origin despite starting with a
 * single slash. The value is normalized first and the normalized path returned.
 */
export function safeRedirect(target: string | null): string {
	if (!target) return '/';
	const path = target.replace(/[\t\r\n]/g, '').replace(/\\/g, '/');
	if (!path.startsWith('/') || path.startsWith('//')) return '/';
	return path;
}
