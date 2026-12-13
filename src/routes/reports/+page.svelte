<script lang="ts">
	import { onMount } from 'svelte';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import AppShell from '$lib/components/app-shell.svelte';
	import BillingFlowGraph from '$lib/components/billing-flow-graph.svelte';
	import { Button } from '$lib/components/ui/button';
	import type { Invoice, Product } from '$lib/domain';
	import { listInvoices } from '$lib/features/billing';
	import { formatMinorUnits, listProducts } from '$lib/features/inventory';
	import {
		buildBillingFlowGraph,
		type ReportGraphMode
	} from '$lib/features/reports/flow-graph';
	import { getAppLanguage, tr } from '$lib/i18n/state.svelte';

	let products = $state<Product[]>([]);
	let invoices = $state<Invoice[]>([]);
	let loading = $state(true);
	let offlineNotice = $state(false);
	let graphMode = $state<ReportGraphMode>('business-flow');

	let graph = $derived(buildBillingFlowGraph(graphMode, products, invoices, getAppLanguage()));

	onMount(() => {
		void load();
	});

	async function load() {
		loading = true;
		const [prodRes, invRes] = await Promise.all([listProducts(), listInvoices()]);
		loading = false;
		if (!prodRes.ok || !invRes.ok) {
			offlineNotice = true;
			return;
		}
		offlineNotice = false;
		products = prodRes.data;
		invoices = invRes.data;
	}
</script>

<svelte:head>
	<title>{tr('nav.reports')} · SVP</title>
</svelte:head>

<AppShell title={tr('nav.reports')} subtitle="Svelte Flow" currentPath="/reports">
	<div class="flex flex-col gap-gutter-lg">
		<div class="flex flex-wrap items-center justify-between gap-gutter-md">
			<div>
				<h1 class="font-heading text-headline-lg font-bold text-on-surface">
					{tr('nav.reports')}
				</h1>
				<p class="text-body-sm text-on-surface-variant">
					{getAppLanguage() === 'ta'
						? 'நேரடி SQLite விற்பனை, GST மற்றும் சரக்கு ஓட்ட வரைபடங்கள் (Svelte Flow)'
						: 'Interactive live SQLite sales, GST, and inventory flow graphs (powered by Svelte Flow)'}
				</p>
			</div>

			<div class="flex flex-wrap items-center gap-gutter-sm">
				<div
					class="inline-flex rounded-sm border border-outline-variant bg-surface p-0.5"
					role="group"
					aria-label="Graph view"
				>
					<button
						type="button"
						aria-pressed={graphMode === 'business-flow'}
						onclick={() => (graphMode = 'business-flow')}
						class="cursor-pointer rounded-sm px-gutter-sm py-1 text-label-sm font-semibold transition-colors {graphMode ===
						'business-flow'
							? 'bg-primary text-on-primary'
							: 'text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface'}"
					>
						{getAppLanguage() === 'ta' ? 'விற்பனை & சரக்கு ஓட்டம்' : 'Money & Stock Flow'}
					</button>
					<button
						type="button"
						aria-pressed={graphMode === 'inventory-flow'}
						onclick={() => (graphMode = 'inventory-flow')}
						class="cursor-pointer rounded-sm px-gutter-sm py-1 text-label-sm font-semibold transition-colors {graphMode ===
						'inventory-flow'
							? 'bg-primary text-on-primary'
							: 'text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface'}"
					>
						{getAppLanguage() === 'ta' ? 'முக்கிய SKU மதிப்பு' : 'Top SKUs Value Flow'}
					</button>
				</div>

				<Button
					type="button"
					size="sm"
					variant="outline"
					class="rounded-sm bg-surface"
					disabled={loading}
					onclick={load}
				>
					<RefreshCw class="size-4 {loading ? 'animate-spin' : ''}" />
					{getAppLanguage() === 'ta' ? 'புதுப்பி' : 'Refresh'}
				</Button>
			</div>
		</div>

		{#if offlineNotice}
			<div
				class="rounded-card border border-warning bg-warning-container p-gutter-md text-body-sm text-on-warning-container"
				role="status"
			>
				{tr('common.previewMode')}
			</div>
		{/if}

		<!-- Live KPI Strip -->
		<section class="grid grid-cols-1 gap-gutter-md sm:grid-cols-2 lg:grid-cols-4">
			<article class="rounded-card border border-outline-variant bg-surface p-gutter-md">
				<p class="text-label-sm font-semibold text-on-surface-variant uppercase">
					{getAppLanguage() === 'ta' ? 'நிகர விற்பனை' : 'Net Posted Sales'}
				</p>
				<p class="tabular-mono mt-1 text-mono-lg font-semibold text-on-surface">
					₹{formatMinorUnits(graph.summary.grandSalesMinor)}
				</p>
				<p class="mt-0.5 text-label-sm text-on-surface-variant">
					{graph.summary.netInvoiceCount} {tr('dashboard.bills')}
				</p>
			</article>

			<article class="rounded-card border border-outline-variant bg-surface p-gutter-md">
				<p class="text-label-sm font-semibold text-on-surface-variant uppercase">
					{getAppLanguage() === 'ta' ? 'வசூலான GST' : 'GST Collected'}
				</p>
				<p class="tabular-mono mt-1 text-mono-lg font-semibold text-primary">
					₹{formatMinorUnits(graph.summary.taxCollectedMinor)}
				</p>
				<p class="mt-0.5 text-label-sm text-on-surface-variant">
					{tr('common.subtotal')}: ₹{formatMinorUnits(graph.summary.taxableSalesMinor)}
				</p>
			</article>

			<article class="rounded-card border border-outline-variant bg-surface p-gutter-md">
				<p class="text-label-sm font-semibold text-on-surface-variant uppercase">
					{tr('inventory.stockValue')}
				</p>
				<p class="tabular-mono mt-1 text-mono-lg font-semibold text-on-surface">
					₹{formatMinorUnits(graph.summary.stockValueMinor)}
				</p>
				<p class="mt-0.5 text-label-sm text-on-surface-variant">
					{graph.summary.totalSkus} SKUs · {graph.summary.totalUnits}
				</p>
			</article>

			<article class="rounded-card border border-outline-variant bg-surface p-gutter-md">
				<p class="text-label-sm font-semibold text-on-surface-variant uppercase">
					{tr('dashboard.lowStock')}
				</p>
				<p class="tabular-mono mt-1 text-mono-lg font-semibold {graph.summary.outCount > 0 ? 'text-error' : 'text-warning'}">
					{graph.summary.lowCount + graph.summary.outCount} SKUs
				</p>
				<p class="mt-0.5 text-label-sm text-on-surface-variant">
					{graph.summary.lowCount} {tr('common.low')} · {graph.summary.outCount} {tr('common.out')}
				</p>
			</article>
		</section>

		<!-- Interactive Svelte Flow Canvas -->
		<section aria-label="Interactive business flow graph">
			<BillingFlowGraph initialNodes={graph.nodes} initialEdges={graph.edges} />
		</section>
	</div>
</AppShell>
