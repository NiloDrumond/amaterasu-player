import type { ConnectivitySource } from './connectivity.svelte';

/** Whether the tab is showing. Shaped like `ConnectivitySource`. */
export interface VisibilitySource {
	isVisible(): boolean;
	subscribe(onChange: (visible: boolean) => void): () => void;
}

/** Calls `onTick` every `ms`. Returns the teardown. */
export type Timer = (onTick: () => void, ms: number) => () => void;

export interface TriggerSources {
	connectivity: ConnectivitySource;
	visibility: VisibilitySource;
}

export interface TriggerHandlers {
	/** Hears every visibility change, before any trigger it causes. */
	onVisibility(visible: boolean): void;
	/** The tab became visible, or connectivity went online. */
	onTrigger(): void;
}

/**
 * Listens for the moments worth asking the server again: the tab becoming
 * visible and a connectivity transition to online. Only a transition counts: a
 * server down on a LAN never reports one, which is what a caller's timer is
 * for. Returns the teardown.
 */
export function listenForTriggers(
	{ connectivity, visibility }: TriggerSources,
	{ onVisibility, onTrigger }: TriggerHandlers,
): () => void {
	const stopVisibility = visibility.subscribe((visible) => {
		onVisibility(visible);
		if (visible) onTrigger();
	});

	let wasOnline = connectivity.isOnline();
	const stopConnectivity = connectivity.subscribe((online) => {
		if (online && !wasOnline) onTrigger();
		wasOnline = online;
	});

	return () => {
		stopVisibility();
		stopConnectivity();
	};
}

export const intervalTimer: Timer = (onTick, ms) => {
	const id = setInterval(onTick, ms);
	return () => clearInterval(id);
};

export function createVisibilitySource(): VisibilitySource {
	const isVisible = () => document.visibilityState === 'visible';
	return {
		isVisible,
		subscribe(onChange) {
			const notify = () => onChange(isVisible());
			document.addEventListener('visibilitychange', notify);
			return () => document.removeEventListener('visibilitychange', notify);
		},
	};
}
