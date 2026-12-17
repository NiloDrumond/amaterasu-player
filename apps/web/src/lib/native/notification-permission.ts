import { capacitorPlugin } from '$lib/platform';

/**
 * The shell's own `NotificationPermission` plugin (apps/mobile). `request`
 * shows Android's prompt only if it was never answered, and resolves at once
 * below Android 13, where there is nothing to ask.
 */
export interface NotificationPermissionPlugin {
	request(): Promise<{ notifications: string }>;
}

/**
 * Returns what to call when playback starts: it asks for notification
 * permission the first time, so the media notification and lockscreen
 * controls can appear. The answer is not waited on, and a refusal changes
 * nothing: playback goes on either way.
 */
export function notificationPrompt(plugin: NotificationPermissionPlugin | null): () => void {
	let asked = false;
	return () => {
		if (asked || !plugin) return;
		asked = true;
		plugin.request().catch(() => {});
	};
}

/** The prompt for this app, a no-op in the browser. */
export function appNotificationPrompt(): () => void {
	return notificationPrompt(
		capacitorPlugin<NotificationPermissionPlugin>('NotificationPermission'),
	);
}
