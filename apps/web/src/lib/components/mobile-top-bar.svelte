<script lang="ts">
	import * as Sidebar from '$lib/components/ui/sidebar';

	type Props = {
		/** Section name shown beside the trigger, e.g. "Tracks". */
		title?: string;
	};

	let { title }: Props = $props();
</script>

<!--
	Hidden from `md` up: desktop has the persistent sidebar and needs no trigger.
	`pt-[env(safe-area-inset-top)]` keeps the row clear of the status bar / notch
	once the app runs full-bleed in the Capacitor shell.
-->
<header
	class="sticky top-0 z-40 flex h-[calc(3.5rem+env(safe-area-inset-top))] items-center gap-2 border-b bg-background px-2 pt-[env(safe-area-inset-top)] md:hidden"
>
	<Sidebar.Trigger class="size-11" />
	{#if title}
		<span class="truncate font-medium">{title}</span>
	{/if}
</header>
