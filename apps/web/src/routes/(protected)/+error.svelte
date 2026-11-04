<script lang="ts">
	import { page } from '$app/state';
	import ErrorPanel from '$lib/components/error-panel.svelte';

	// Without this boundary a failed page load falls through to the root one and
	// takes the shell with it. Page loads report a network failure as a plain
	// 500, so on a stale session a 500 is read as offline. Anything else means
	// the server answered, such as a real 404 after reconnecting.
	const offline = $derived(
		page.error?.offline === true || (page.data.stale === true && page.status === 500),
	);
</script>

<ErrorPanel {offline} />
