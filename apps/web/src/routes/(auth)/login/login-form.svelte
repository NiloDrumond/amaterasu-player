<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { Button } from '$lib/components/ui/button/index';
	import * as Card from '$lib/components/ui/card/index';
	import { FieldGroup, Field, FieldLabel, FieldError } from '$lib/components/ui/field/index';
	import { Input } from '$lib/components/ui/input/index';
	import { signIn } from '$lib/services/auth-service';
	import { safeRedirect } from '$lib/services/auth-redirect';
	import { cn } from '$lib/utils';
	import type { HTMLAttributes } from 'svelte/elements';

	let { class: className, ...restProps }: HTMLAttributes<HTMLDivElement> = $props();

	const id = $props.id();
	let error = $state<string | null>(null);
	let submitting = $state(false);

	async function onsubmit(event: SubmitEvent) {
		// There is no server to post to: the form action this replaced could not
		// survive the static build.
		event.preventDefault();
		if (submitting) return;

		const data = new FormData(event.currentTarget as HTMLFormElement);
		const email = String(data.get('email') ?? '');
		const password = String(data.get('password') ?? '');

		submitting = true;
		error = null;
		const result = await signIn(fetch, { email, password });
		submitting = false;

		if (result.error) {
			error = result.error;
			return;
		}

		// `redirectTo` arrives from the auth guards and is attacker-controllable
		// via a crafted link, so it is sanitized before we navigate.
		await goto(safeRedirect(page.url.searchParams.get('redirectTo')), {
			// The session is established; forgetting the login page means Back
			// does not return to a form that would bounce straight out again.
			replaceState: true,
			invalidateAll: true,
		});
	}
</script>

<div class={cn('flex flex-col gap-6', className)} {...restProps}>
	<Card.Root>
		<Card.Header class="text-center">
			<Card.Title class="text-xl">Login</Card.Title>
		</Card.Header>
		<Card.Content>
			<form {onsubmit}>
				<FieldGroup>
					{#if error}
						<FieldError errors={[{ message: error }]} />
					{/if}
					<Field>
						<FieldLabel for="email-{id}">Email</FieldLabel>
						<Input id="email-{id}" name="email" type="email" placeholder="m@example.com" required />
					</Field>
					<Field>
						<div class="flex items-center">
							<FieldLabel for="password-{id}">Password</FieldLabel>
						</div>
						<Input id="password-{id}" name="password" type="password" required />
					</Field>
					<Field>
						<Button type="submit" disabled={submitting}>Login</Button>
					</Field>
				</FieldGroup>
			</form>
		</Card.Content>
	</Card.Root>
</div>
