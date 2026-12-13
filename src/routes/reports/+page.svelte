<script lang="ts">
	import { onMount } from 'svelte';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import AppShell from '$lib/components/app-shell.svelte';
	import MetricCharts from '$lib/components/metric-charts.svelte';
	import { Button } from '$lib/components/ui/button';
	import type { Invoice, Product } from '$lib/domain';
	import { listInvoices } from '$lib/features/billing';
	import { formatMinorUnits, listProducts } from '$lib/features/inventory';
	import { computeReportsAnalytics } from '$lib/features/reports/analytics';
	import { getAppLanguage, tr } from '$lib/i18n/state.svelte';

	let products = $state<Product[]>([]);
	let invoices = $state<Invoice[]>([]);
	let loading = $state(true);
	let offlineNotice = $state(false);

	let analytics = $derived(computeReportsAnalytics(products, invoices));
	let lang = $derived(getAppLanguage());

	let okPct = $derived(
		analytics.totalSkus > 0 ? Math.round((analytics.okCount / analytics.totalSkus) * 100) : 0
	);
	let lowPct = $derived(
		analytics.totalSkus > 0 ? Math.round((analytics.lowCount / analytics.totalSkus) * 100) : 0
	);
	let outPct = $derived(
		analytics.totalSkus > 0 ? Math.max(0, 100 - okPct - lowPct) : 0
	);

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

<AppShell title={tr('nav.reports')} subtitle={tr('nav.reports')} currentPath="/reports">
	<div class="flex flex-col gap-gutter-lg">
		<div class="flex flex-wrap items-center justify-between gap-gutter-md">
			<div>
				<h1 class="font-heading text-headline-lg font-bold text-on-surface">
					{tr('nav.reports')}
				</h1>
				<p class="text-body-sm text-on-surface-variant">
					{lang === 'ta'
						? 'நேரடி SQLite விற்பனை, GST மற்றும் சரக்கு அளவீடுகள்'
						: 'Live SQLite sales, GST, and inventory metric charts'}
				</p>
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
				{lang === 'ta' ? 'புதுப்பி' : 'Refresh'}
			</Button>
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
					{lang === 'ta' ? 'நிகர விற்பனை' : 'Net Posted Sales'}
				</p>
				<p class="tabular-mono mt-1 text-mono-lg font-semibold text-on-surface">
					₹{formatMinorUnits(analytics.grandSalesMinor)}
				</p>
				<p class="mt-0.5 text-label-sm text-on-surface-variant">
					{analytics.netInvoiceCount} {tr('dashboard.bills')} · {analytics.reversedCount} {tr('dashboard.reversed')}
				</p>
			</article>

			<article class="rounded-card border border-outline-variant bg-surface p-gutter-md">
				<p class="text-label-sm font-semibold text-on-surface-variant uppercase">
					{lang === 'ta' ? 'வசூலான GST' : 'GST Collected'}
				</p>
				<p class="tabular-mono mt-1 text-mono-lg font-semibold text-primary">
					₹{formatMinorUnits(analytics.taxCollectedMinor)}
				</p>
				<p class="mt-0.5 text-label-sm text-on-surface-variant">
					{tr('common.subtotal')}: ₹{formatMinorUnits(analytics.taxableSalesMinor)}
				</p>
			</article>

			<article class="rounded-card border border-outline-variant bg-surface p-gutter-md">
				<p class="text-label-sm font-semibold text-on-surface-variant uppercase">
					{tr('inventory.stockValue')}
				</p>
				<p class="tabular-mono mt-1 text-mono-lg font-semibold text-on-surface">
					₹{formatMinorUnits(analytics.stockValueMinor)}
				</p>
				<p class="mt-0.5 text-label-sm text-on-surface-variant">
					{analytics.totalSkus} SKUs · {analytics.totalUnits}
				</p>
			</article>

			<article class="rounded-card border border-outline-variant bg-surface p-gutter-md">
				<p class="text-label-sm font-semibold text-on-surface-variant uppercase">
					{tr('dashboard.lowStock')}
				</p>
				<p class="tabular-mono mt-1 text-mono-lg font-semibold {analytics.outCount > 0 ? 'text-error' : 'text-warning'}">
					{analytics.lowCount + analytics.outCount} SKUs
				</p>
				<p class="mt-0.5 text-label-sm text-on-surface-variant">
					{analytics.lowCount} {tr('common.low')} · {analytics.outCount} {tr('common.out')}
				</p>
			</article>
		</section>

		<!-- Sales Trend & Top SKUs Metric Charts -->
		<MetricCharts {analytics} />

		<!-- Inventory Stock Health Breakdown -->
		<section class="space-y-gutter-sm rounded-card border border-outline-variant bg-surface p-gutter-lg">
			<div class="flex flex-wrap items-center justify-between gap-gutter-sm">
				<h2 class="font-heading text-headline-md font-semibold text-on-surface">
					{lang === 'ta' ? 'சரக்கு இருப்பு நிலை' : 'Inventory Stock Health'}
				</h2>
				<div class="tabular-mono flex flex-wrap items-center gap-gutter-md text-mono-sm text-on-surface-variant">
					<span class="text-success">{analytics.okCount} OK ({okPct}%)</span>
					<span class="text-warning">{analytics.lowCount} {tr('common.low')} ({lowPct}%)</span>
					<span class="text-error">{analytics.outCount} {tr('common.out')} ({outPct}%)</span>
				</div>
			</div>
			<div class="flex h-3 w-full overflow-hidden rounded-sm bg-surface-container-low">
				{#if okPct > 0}
					<div style={`width: ${okPct}%`} class="h-full bg-success"></div>
				{/if}
				{#if lowPct > 0}
					<div style={`width: ${lowPct}%`} class="h-full bg-warning"></div>
				{/if}
				{#if outPct > 0}
					<div style={`width: ${outPct}%`} class="h-full bg-error"></div>
				{/if}
			</div>
		</section>
	</div>
</AppShell>
