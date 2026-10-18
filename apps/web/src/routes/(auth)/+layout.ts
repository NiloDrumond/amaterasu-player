import { redirect } from '@sveltejs/kit';
import type { LayoutLoad } from './$types';
import { getCurrentUser } from '$lib/services/auth-service';
import { classifyGuardResult } from '$lib/services/auth-guard';

export const load: LayoutLoad = async ({ fetch }) => {
	const { status } = await getCurrentUser(fetch);
	// Only an existing session redirects away. Every other outcome, offline
	// included, renders the login form: an erroring login page leaves no way back.
	if (classifyGuardResult(status) === 'authenticated') {
		redirect(303, '/');
	}
};
