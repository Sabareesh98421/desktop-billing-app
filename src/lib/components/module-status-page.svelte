<script lang="ts">
	import Package from '@lucide/svelte/icons/package';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import AppShell from './app-shell.svelte';
	import { Badge } from './ui/badge';
	import { Button } from './ui/button';

	let {
		title,
		currentPath,
		status,
		description
	}: { title: string; currentPath: string; status: string; description: string } = $props();
</script>

<svelte:head>
	<title>{title} · Desktop Billing</title>
	<meta name="description" content={`${title} module status in Desktop Billing.`} />
</svelte:head>

<AppShell {title} {currentPath} subtitle="Module status">
	<section class="max-w-3xl space-y-gutter-lg">
		<div>
			<Badge class="bg-surface-container text-on-surface-variant">{status}</Badge>
			<h1 class="mt-gutter-md font-heading text-headline-lg font-bold text-on-surface">{title}</h1>
			<p class="mt-gutter-xs text-body-md text-on-surface-variant">{description}</p>
		</div>

		<div class="rounded-card border border-outline-variant bg-surface p-gutter-lg">
			<div class="flex items-start gap-gutter-md">
				<div class="flex size-10 shrink-0 items-center justify-center rounded-card bg-primary-tint text-primary" aria-hidden="true">
					<Package class="size-5" />
				</div>
				<div>
					<h2 class="font-heading text-headline-md font-semibold">Inventory is ready for workflow testing</h2>
					<p class="mt-gutter-xs text-body-sm text-on-surface-variant">
						Product creation, catalog search, and stock adjustments are available in the current build. This module's own workflows are not implemented yet.
					</p>
					<Button href="/" class="mt-gutter-md rounded-sm">
						<ArrowLeft />
						Open Inventory
					</Button>
				</div>
			</div>
		</div>
	</section>
</AppShell>
