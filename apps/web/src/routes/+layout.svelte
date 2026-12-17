<script lang="ts">
	import './layout.css';
	import favicon from '$lib/assets/favicon.svg';
	import { ModeWatcher, mode } from 'mode-watcher';
	import { Toaster } from 'svelte-sonner';

	let { children } = $props();

	$effect(() => {
		// The boot placeholder in app.html covers the gap before hydration.
		document.getElementById('boot')?.remove();
	});
</script>

<svelte:head><link rel="icon" href={favicon} /></svelte:head>
<ModeWatcher />
<Toaster closeButton richColors theme={mode.current ?? 'system'} />
{@render children()}
