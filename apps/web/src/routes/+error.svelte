<script lang="ts">
	import { page } from '$app/state';
	import ErrorPanel from '$lib/components/error-panel.svelte';
</script>

<ErrorPanel offline={page.error?.offline === true} />
