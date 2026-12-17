<script lang="ts">
	import { Icons } from '$lib/components/ui/icons';
</script>

<!--
	The `.drag-handle` class is the selector the row's draggable attachment is
	configured with, so dragging only starts from here and never from the row
	body. Hover-revealed and `md:`-only: reordering is a desktop interaction,
	and touch reordering is deliberately out of scope.
-->
<div
	class="drag-handle hidden cursor-grab items-center justify-center text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100 active:cursor-grabbing md:flex"
>
	<Icons.Grip class="size-4" />
</div>
