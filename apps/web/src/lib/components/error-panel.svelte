<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { Button } from '$lib/components/ui/button';
	import { getConnectivity } from '$lib/state/connectivity.svelte';
	import { getSessionRecheck } from '$lib/state/session-recheck';

	let { offline }: { offline: boolean } = $props();

	const connectivity = getConnectivity();
	const recheck = getSessionRecheck();
	const stale = $derived(page.data.stale === true);

	// Reconnecting recovers without a tap. React to an offline -> online
	// transition only: a page that mounts while already "online" (LAN up, server
	// down) must sit still and wait for "Try again", not retry in a loop. A stale
	// session leaves this to its recheck, which hears the same transition.
	let wasOnline = connectivity.online;
	$effect(() => {
		const online = connectivity.online;
		if (offline && online && !wasOnline && !stale) void tryAgain();
		wasOnline = online;
	});

	// A recheck's rerun normally reloads the failed page along with the layout,
	// but a page that failed again in that rerun still has to recover once the
	// session is fresh. This is a transition too: a mid-session outage is never
	// stale, so it stays on "Try again".
	// svelte-ignore state_referenced_locally
	let wasStale = stale;
	$effect(() => {
		if (offline && wasStale && !stale) void invalidateAll();
		wasStale = stale;
	});

	// A rerun under the shell goes through the probe: the server may be up and
	// answering 5xx, which would throw from the layout and unmount the shell and
	// the player. Under the root boundary there is no shell left to protect.
	function tryAgain() {
		return recheck ? recheck.retry() : invalidateAll();
	}

	// Under the shell the layouts survive this error, and a session that expired
	// is only noticed when they ask the server, so ask once home has opened.
	async function goHome() {
		await goto(resolve('/'), { invalidateAll: !recheck });
		await recheck?.retry();
	}
</script>

<div class="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-center">
	{#if offline}
		<p class="text-xl font-semibold">You're offline</p>
		<p class="max-w-md text-sm text-muted-foreground">
			Can't reach the server. Try again once you're connected.
		</p>
		<div class="flex gap-2">
			<!-- Under the root boundary there is no cached user, so the guard that
				threw this would stop /downloads the same way. -->
			{#if recheck}
				<Button variant="outline" size="sm" href={resolve('/downloads')}>Downloads</Button>
			{/if}
			<Button variant="outline" size="sm" onclick={tryAgain}>Try again</Button>
		</div>
	{:else}
		<p class="text-4xl font-semibold tabular-nums">{page.status}</p>
		<p class="max-w-md text-sm text-muted-foreground">
			{page.error?.message ?? 'Something went wrong.'}
		</p>
		<Button variant="outline" size="sm" onclick={goHome}>Go home</Button>
	{/if}
</div>
