const GATEWAY_STATUSES = new Set([502, 503, 504]);

/**
 * Whether a status says the server could not be reached, from a proxy in front
 * of it rather than from the server. The client cannot tell who sent it, so this
 * is the one reading of these statuses: the app's own API does not send them
 * from the routes the guards ask, and a plain 500 stays a server error.
 */
export function isGatewayFailure(status: number): boolean {
	return GATEWAY_STATUSES.has(status);
}
