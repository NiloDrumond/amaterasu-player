<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Button } from '$lib/components/ui/button/index';
	import * as Card from '$lib/components/ui/card/index';
	import * as Dialog from '$lib/components/ui/dialog';
	import { FieldGroup, Field, FieldLabel, FieldError } from '$lib/components/ui/field/index';
	import { Input } from '$lib/components/ui/input/index';
	import {
		checkAddress,
		chooseServer,
		type CheckedServer,
		type CheckOutcome,
	} from '$lib/services/server-address';
	import { buildRules, serverDataOnThisDevice } from '$lib/services/server-data';

	let { data } = $props();

	const id = $props.id();
	// Changing from a saved address starts from it, so a small fix is a small edit.
	// svelte-ignore state_referenced_locally
	let input = $state(data.current?.address ?? '');
	let busy = $state(false);
	let error = $state<string | null>(null);
	/** A Server older than the minimum, waiting for the listener to continue anyway. */
	let tooOld = $state<CheckedServer | null>(null);
	/** A different Server, waiting for the listener to confirm clearing. */
	let switching = $state<{
		downloads: number;
		outbox: number;
		confirm: () => Promise<void>;
	} | null>(null);
	let confirmOpen = $state(false);

	const MESSAGES: Record<Exclude<CheckOutcome['kind'], 'server'>, string> = {
		'needs-https': 'The app needs an https:// address.',
		unreachable:
			"Can't reach that address. Check it and your connection. A Server too old for this app also looks like this.",
		'not-amaterasu': 'That address answered, but it isn’t an Amaterasu Server.',
	};

	async function onsubmit(event: SubmitEvent) {
		event.preventDefault();
		if (busy) return;
		busy = true;
		error = null;
		tooOld = null;
		try {
			const outcome = await checkAddress(input, { fetch, rules: buildRules });
			if (outcome.kind !== 'server') {
				error = MESSAGES[outcome.kind];
			} else if (outcome.tooOld) {
				tooOld = outcome;
			} else {
				await choose(outcome);
			}
		} finally {
			busy = false;
		}
	}

	async function choose(server: CheckedServer) {
		busy = true;
		try {
			const result = await chooseServer(server, serverDataOnThisDevice());
			if (result.kind === 'saved') {
				await toSignIn();
			} else {
				switching = result;
				confirmOpen = true;
			}
		} catch {
			error = "Couldn't save the address. Try again.";
		} finally {
			busy = false;
		}
	}

	async function confirmSwitch() {
		if (!switching) return;
		busy = true;
		try {
			await switching.confirm();
			confirmOpen = false;
			await toSignIn();
		} catch {
			// The old address stays until every clear has run, so trying again finishes it.
			error = "Couldn't clear this device's data. The old Server is still in use; try again.";
			confirmOpen = false;
		} finally {
			busy = false;
		}
	}

	function toSignIn() {
		return goto(resolve('/login'), { replaceState: true, invalidateAll: true });
	}

	const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
</script>

<svelte:head>
	<title>Amaterasu Player</title>
</svelte:head>

<div class="flex min-h-svh flex-col items-center justify-center gap-6 bg-muted p-6 md:p-10">
	<div class="flex w-full max-w-sm flex-col gap-6">
		<span class="flex items-center gap-2 self-center text-3xl font-medium">Amaterasu Player</span>

		<Card.Root>
			<Card.Header class="text-center">
				<Card.Title class="text-xl">Server</Card.Title>
			</Card.Header>
			<Card.Content>
				<form {onsubmit}>
					<FieldGroup>
						{#if error}
							<FieldError errors={[{ message: error }]} />
						{/if}
						<Field>
							<FieldLabel for="address-{id}">Address</FieldLabel>
							<Input
								id="address-{id}"
								name="address"
								type="text"
								inputmode="url"
								autocapitalize="none"
								autocomplete="url"
								spellcheck={false}
								placeholder="music.example.com"
								required
								bind:value={input}
								oninput={() => (tooOld = null)}
							/>
						</Field>
						{#if tooOld?.tooOld}
							<p class="text-sm text-muted-foreground" role="alert">
								This Server is version {tooOld.tooOld.actual}, older than the {tooOld.tooOld
									.minimum} this app needs. Update the Server, or continue anyway.
							</p>
							<Field>
								<Button
									type="button"
									variant="secondary"
									disabled={busy}
									onclick={() => tooOld && choose(tooOld)}>Continue anyway</Button
								>
							</Field>
						{:else}
							<Field>
								<Button type="submit" disabled={busy}>{busy ? 'Checking…' : 'Continue'}</Button>
							</Field>
						{/if}
						{#if data.current}
							<a
								href={resolve('/login')}
								class="text-center text-sm underline-offset-4 hover:underline">Back to sign in</a
							>
						{/if}
					</FieldGroup>
				</form>
			</Card.Content>
		</Card.Root>
	</div>
</div>

<Dialog.Root bind:open={confirmOpen}>
	<Dialog.Content class="sm:max-w-sm">
		<Dialog.Header>
			<Dialog.Title>Switch to a different Server?</Dialog.Title>
			<Dialog.Description>
				{#if switching}
					This is not the Server you used before. Switching removes {plural(
						switching.downloads,
						'download',
						'downloads',
					)} and {plural(
						switching.outbox,
						'unsent play or favourite',
						'unsent plays and favourites',
					)}
					from this device, and signs you out.
				{/if}
			</Dialog.Description>
		</Dialog.Header>
		<Dialog.Footer>
			<Button variant="ghost" onclick={() => (confirmOpen = false)}>Cancel</Button>
			<Button variant="destructive" disabled={busy} onclick={confirmSwitch}>
				{busy ? 'Switching…' : 'Switch'}
			</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
