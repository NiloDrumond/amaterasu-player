<script lang="ts">
	import { page } from '$app/state';
	import ErrorPanel from '$lib/components/error-panel.svelte';

	// Without this boundary a failed page load falls through to the root one and
	// takes the shell with it.
</script>

<ErrorPanel offline={page.error?.offline === true} />
