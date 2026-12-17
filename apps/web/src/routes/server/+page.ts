import type { PageLoad } from './$types';
import { serverAddress } from '$lib/services/device-settings';

/** Onboarding, and "Change server" from sign-in. Outside both route groups, so nothing here needs a Server. */
export const load: PageLoad = async () => ({ current: await serverAddress() });
