<script lang="ts">
	import { resolve } from '$app/paths';
	import LoginForm from './login-form.svelte';

	let { data } = $props();
</script>

<!-- The shell's title names the playing track, and nothing resets it on the way out. -->
<svelte:head>
	<title>Amaterasu Player</title>
</svelte:head>

<div class="flex min-h-svh flex-col items-center justify-center gap-6 bg-muted p-6 md:p-10">
	<div class="flex w-full max-w-sm flex-col gap-6">
		<a href="##" class="flex items-center gap-2 self-center text-3xl font-medium"
			>Amaterasu Player</a
		>

		<LoginForm />

		{#if data.server}
			<p class="text-center text-sm text-muted-foreground">
				<span class="break-all">{data.server.address}</span>
				·
				<a href={resolve('/server')} class="underline-offset-4 hover:underline">Change server</a>
			</p>
		{/if}
	</div>
</div>
