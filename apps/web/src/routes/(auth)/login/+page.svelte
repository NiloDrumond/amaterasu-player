<script lang="ts">
	import LoginForm from './login-form.svelte';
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
	</div>
</div>
