<script lang="ts">
	import { page } from '$app/state';
	import * as Sidebar from '$lib/components/ui/sidebar';
	import { getPageHeading } from '$lib/state/page-heading.svelte';
	import { pageSection } from '$lib/utils/page-section';

	const heading = getPageHeading();
	const section = $derived(pageSection(page.url.pathname));
</script>

<!--
	Hidden from `md` up: desktop has the persistent sidebar and needs no trigger.
	`pt-[env(safe-area-inset-top)]` keeps the row clear of the status bar / notch
	once the app runs full-bleed in the Capacitor shell.
-->
<header
	class="sticky top-0 z-40 flex h-[calc(3.5rem+env(safe-area-inset-top))] items-center gap-2 border-b bg-background px-2 pt-[env(safe-area-inset-top)] md:hidden"
>
	<Sidebar.Trigger class="size-10" />
	{#if section}
		<!--
			The section is `shrink-0` and the item truncates, so a long album name
			gives way rather than squeezing out the label that says where you are.
		-->
		<a href={section.href} class="shrink-0 font-medium no-underline hover:underline">
			{section.label}
		</a>
		{#if heading.item}
			<span class="shrink-0 text-muted-foreground" aria-hidden="true">·</span>
			<span class="truncate font-medium">{heading.item}</span>
		{/if}
	{/if}
</header>
