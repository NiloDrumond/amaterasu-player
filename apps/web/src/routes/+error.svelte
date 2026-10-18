<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { Button } from '$lib/components/ui/button';
	import { getConnectivity } from '$lib/state/connectivity.svelte';

	const offline = $derived(page.error?.offline === true);
	const connectivity = getConnectivity();

	// Reconnecting recovers without a tap.
	$effect(() => {
		if (offline && connectivity.online) void invalidateAll();
	});
</script>

<div class="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-center">
	{#if offline}
		<p class="text-xl font-semibold">You're offline</p>
		<p class="max-w-md text-sm text-muted-foreground">
			Can't reach the server. This page will reload when you're back online.
		</p>
		<!-- P5: add the Downloads link here. -->
		<Button variant="outline" size="sm" onclick={() => invalidateAll()}>Try again</Button>
	{:else}
		<p class="text-4xl font-semibold tabular-nums">{page.status}</p>
		<p class="max-w-md text-sm text-muted-foreground">
			{page.error?.message ?? 'Something went wrong.'}
		</p>
		<Button href="/" variant="outline" size="sm">Go home</Button>
	{/if}
</div>
