type GatewayStatus = 502 | 503 | 504;

const GATEWAY_STATUSES = new Set<number>([502, 503, 504] satisfies GatewayStatus[]);

/**
 * Whether a status says the server could not be reached, from a proxy in front
 * of it rather than from the server. The client cannot tell who sent it, so this
 * is the one reading of these statuses: the app's own API does not send them
 * from the routes the guards ask, and a plain 500 stays a server error.
 */
export function isGatewayFailure(status: number): status is GatewayStatus {
	return GATEWAY_STATUSES.has(status);
}

/**
 * Whether a request never reached the server: no response at all (a null
 * status, which `api()` produces only when the connection itself fails) or a
 * gateway saying the server behind it is down. Every reading of "offline"
 * shares this, so a proxy's 502 never means something different in one place.
 */
export function isServerUnreachable(status: number | null): status is null | GatewayStatus {
	return status === null || isGatewayFailure(status);
}
