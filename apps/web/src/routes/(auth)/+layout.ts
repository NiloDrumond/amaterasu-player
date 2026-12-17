import { redirect } from '@sveltejs/kit';
import type { LayoutLoad } from './$types';
import { getCurrentUser } from '$lib/services/auth-service';
import { classifyGuardResult } from '$lib/services/auth-guard';
import { serverAddress } from '$lib/services/device-settings';
import { needsOnboarding } from '$lib/services/server-data';

export const load: LayoutLoad = async ({ fetch }) => {
	if (await needsOnboarding()) redirect(303, '/server');
	const { status } = await getCurrentUser(fetch);
	// Only an existing session redirects away. Every other outcome, offline
	// included, renders the login form: an erroring login page leaves no way back.
	if (classifyGuardResult(status) === 'authenticated') {
		redirect(303, '/');
	}
	// Shown on sign-in with "Change server"; null in the browser deployment.
	return { server: await serverAddress() };
};
