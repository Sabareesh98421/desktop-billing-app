<script lang="ts">
	import { onMount } from 'svelte';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import FileUp from '@lucide/svelte/icons/file-up';
	import AppShell from '$lib/components/app-shell.svelte';
	import BillingFlowGraph from '$lib/components/billing-flow-graph.svelte';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import type { Invoice, Product } from '$lib/domain';
	import { listInvoices } from '$lib/features/billing';
	import { formatMinorUnits, getStockStatus, listProducts } from '$lib/features/inventory';
	import { buildBillingFlowGraph, type ReportGraphMode } from '$lib/features/reports/flow-graph';
	import { getAppLanguage, tr } from '$lib/i18n/state.svelte';

	let products = $state<Product[]>([]);
	let invoices = $state<Invoice[]>([]);
	let loading = $state(true);
	let offlineNotice = $state(false);
	let expandedId = $state<string | null>(null);
	let graphMode = $state<ReportGraphMode>('business-flow');

	let flowGraph = $derived(buildBillingFlowGraph(graphMode, products, invoices, getAppLanguage()));

	// Live 7-day sales sparkline points computed from netInvoices
	let sevenDaySpark = $derived.by(() => {
		const now = new Date();
		const buckets = Array.from({ length: 7 }, (_, i) => {
			const day = new Date(now);
			day.setDate(now.getDate() - (6 - i));
			return netInvoices
				.filter((inv) => isSameLocalDay(inv.createdAt, day))
				.reduce((s, inv) => s + inv.grandTotalMinor, 0);
		});
		const maxVal = Math.max(1, ...buckets);
		const points = buckets
			.map((v, i) => {
				const x = Math.round(4 + (i * 132) / 6);
				const y = Math.round(32 - (v / maxVal) * 26);
				return `${x},${y}`;
			})
			.join(' ');
		const total7d = buckets.reduce((a, b) => a + b, 0);
		return { points, total7d };
	});

	const todayLabel = new Intl.DateTimeFormat('en-IN', {
		weekday: 'long',
		day: 'numeric',
		month: 'short',
		year: 'numeric'
	}).format(new Date());

	let reversedInvoiceIds = $derived(
		new Set(invoices.map((i) => i.reversalOfId).filter((id): id is string => Boolean(id)))
	);

	function isSameLocalDay(iso: string, ref: Date): boolean {
		const d = new Date(iso);
		if (Number.isNaN(d.getTime())) return false;
		return (
			d.getFullYear() === ref.getFullYear() &&
			d.getMonth() === ref.getMonth() &&
			d.getDate() === ref.getDate()
		);
	}

	let netInvoices = $derived(
		invoices.filter(
			(inv) => inv.status === 'posted' && !inv.reversalOfId && !reversedInvoiceIds.has(inv.id)
		)
	);

	let todaysSalesMinor = $derived.by(() => {
		const now = new Date();
		return netInvoices
			.filter((inv) => isSameLocalDay(inv.createdAt, now))
			.reduce((sum, inv) => sum + inv.grandTotalMinor, 0);
	});

	let activeInvoiceCount = $derived(netInvoices.length);
	let lowStockCount = $derived(products.filter((p) => getStockStatus(p) === 'Low').length);
	let outOfStockCount = $derived(products.filter((p) => getStockStatus(p) === 'Out').length);

	let postedTotalMinor = $derived(
		netInvoices.reduce((sum, inv) => sum + inv.grandTotalMinor, 0)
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
		products = prodRes.data;
		invoices = invRes.data;
		if (invoices.length > 0 && !expandedId) expandedId = invoices[0].id;
	}

	function toggleRow(id: string) {
		expandedId = expandedId === id ? null : id;
	}

	function formatDateTime(iso: string): string {
		const d = new Date(iso);
		if (Number.isNaN(d.getTime())) return iso;
		return new Intl.DateTimeFormat('en-IN', {
			day: 'numeric',
			month: 'short',
			hour: '2-digit',
			minute: '2-digit'
		}).format(d);
	}
</script>

<svelte:head>
	<title>{tr('dashboard.title')} · Desktop Billing</title>
</svelte:head>

<AppShell title={tr('dashboard.title')} subtitle={todayLabel} currentPath="/dashboard">
	<div class="flex flex-col gap-gutter-lg">
		<!-- Page Header -->
		<div class="flex flex-wrap items-center justify-between gap-gutter-md">
			<div>
				<h1 class="font-heading text-headline-lg font-bold text-on-surface">{tr('dashboard.title')}</h1>
				<p class="text-body-sm text-on-surface-variant">{tr('dashboard.workspace')} · {todayLabel}</p>
			</div>
			<div class="flex items-center gap-gutter-sm">
				<Button href="/inventory/import" variant="outline" size="sm" class="rounded-sm bg-surface">
					<FileUp class="size-4" /> {tr('inventory.importFile')}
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

		<!-- Stitch Asymmetric Summary Row: 3 / 3 / 6 of 12 cols -->
		<section aria-label="Business summary" class="grid grid-cols-1 items-stretch gap-gutter-md md:grid-cols-12">
			<!-- Narrow Card 1: Today's Sales (3 cols) -->
			<article
				class="cascade-1 flex h-full flex-col justify-between gap-gutter-sm rounded-card border border-outline-variant bg-surface p-gutter-lg md:col-span-3"
			>
				<header class="flex items-center justify-between gap-gutter-xs">
					<h2 class="text-label-lg font-semibold text-on-surface-variant">{tr('dashboard.todaysSales')}</h2>
					<span
						class="tabular-mono rounded-sm bg-success-container px-1.5 py-0.5 text-mono-sm text-on-success-container"
					>
						{activeInvoiceCount} {tr('dashboard.bills')}
					</span>
				</header>
				<div>
					<p class="tabular-mono text-mono-lg font-semibold text-on-surface">
						₹{formatMinorUnits(todaysSalesMinor)}
					</p>
					<p class="mt-1 text-body-sm text-on-surface-variant">
						{tr('dashboard.totalPosted')}: ₹{formatMinorUnits(postedTotalMinor)}
					</p>
				</div>
			</article>

			<!-- Narrow Card 2: Low Stock (3 cols) -->
			<article
				class="cascade-2 flex h-full flex-col justify-between gap-gutter-sm rounded-card border border-outline-variant bg-surface p-gutter-lg md:col-span-3"
			>
				<header class="flex items-center justify-between gap-gutter-xs">
					<h2 class="text-label-lg font-semibold text-on-surface-variant">{tr('dashboard.lowStock')}</h2>
					<span
						class="tabular-mono rounded-sm px-1.5 py-0.5 text-mono-sm {outOfStockCount > 0
							? 'bg-error-container text-on-error-container'
							: 'bg-warning-container text-on-warning-container'}"
					>
						{outOfStockCount} {tr('common.out')}
					</span>
				</header>
				<div>
					<p
						class="tabular-mono text-mono-lg font-semibold {lowStockCount + outOfStockCount > 0
							? 'text-warning'
							: 'text-success'}"
					>
						{lowStockCount + outOfStockCount} SKUs
					</p>
					<a
						href="/"
						class="mt-1 inline-flex items-center gap-1 text-body-sm text-primary hover:underline"
					>
						{tr('dashboard.reviewReorder')}
						<ArrowRight class="size-3.5" aria-hidden="true" />
					</a>
				</div>
			</article>

			<!-- Wide Card 3: Debtors & Credit Overview (6 cols) -->
			<article
				class="cascade-3 flex h-full flex-col justify-between gap-gutter-sm rounded-card border border-outline-variant bg-surface p-gutter-lg md:col-span-6"
			>
				<header class="flex items-center justify-between gap-gutter-sm">
					<div class="flex items-center gap-gutter-sm">
						<h2 class="text-label-lg font-semibold text-on-surface-variant">{tr('dashboard.debtorsCredit')}</h2>
						<span
							class="rounded-sm bg-surface-container px-gutter-sm py-0.5 text-label-sm font-semibold text-on-surface-variant"
						>
							{tr('dashboard.ledgerSynced')}
						</span>
					</div>
					<a href="/debtors" class="text-label-lg font-semibold text-primary hover:underline">
						{tr('dashboard.openDebtors')}
					</a>
				</header>
				<div class="flex flex-wrap items-end justify-between gap-gutter-md">
					<div>
						<p class="tabular-mono text-mono-lg font-semibold text-on-surface">
							{reversedInvoiceIds.size} {tr('dashboard.reversed')} · {activeInvoiceCount} {tr('dashboard.bills')}
						</p>
						<p class="mt-1 text-body-sm text-on-surface-variant">
							{tr('dashboard.debtorsNote')}
						</p>
					</div>
					<!-- Stitch Compact 7-Day Live Trend Sparkline -->
					<div class="flex items-center gap-gutter-sm">
						<svg
							width="140"
							height="36"
							viewBox="0 0 140 36"
							fill="none"
							aria-label="7-day net sales trend"
						>
							<polyline
								points={sevenDaySpark.points}
								stroke="var(--color-primary)"
								stroke-width="2"
								fill="none"
								stroke-linecap="round"
								stroke-linejoin="round"
							/>
						</svg>
						<span class="tabular-mono text-mono-sm font-semibold text-primary">
							₹{formatMinorUnits(sevenDaySpark.total7d)} (7d)
						</span>
					</div>
				</div>
			</article>
		</section>

		<!-- Live Interactive Business Flow Graph (Svelte Flow) -->
		<section
			aria-label="Live business flow graph"
			class="overflow-hidden rounded-card border border-outline-variant bg-surface"
		>
			<div class="flex flex-wrap items-center justify-between gap-gutter-md border-b border-outline-variant px-gutter-lg py-gutter-md">
				<div>
					<h2 class="font-heading text-headline-md font-semibold text-on-surface">
						{getAppLanguage() === 'ta' ? 'விற்பனை & சரக்கு ஓட்ட வரைபடம்' : 'Live Business Flow'}
					</h2>
					<p class="text-body-sm text-on-surface-variant">
						{getAppLanguage() === 'ta'
							? 'SQLite நேரடி இருப்பு, பில்லிங் மற்றும் GST ஓட்டம் (Svelte Flow)'
							: 'Interactive SQLite inventory, billing, and GST flow — drag, zoom, or switch view'}
					</p>
				</div>
				<div class="flex flex-wrap items-center gap-gutter-sm">
					<div
						class="inline-flex rounded-sm border border-outline-variant bg-surface p-0.5"
						role="group"
						aria-label="Dashboard graph mode"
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
							{getAppLanguage() === 'ta' ? 'பணம் & சரக்கு' : 'Money & Stock'}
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
							{getAppLanguage() === 'ta' ? 'முக்கிய SKU' : 'Top SKUs'}
						</button>
					</div>
					<a href="/reports" class="text-label-lg font-semibold text-primary hover:underline">
						{getAppLanguage() === 'ta' ? 'முழு அறிக்கைகள் →' : 'Full Reports →'}
					</a>
				</div>
			</div>
			<div class="p-gutter-md">
				<BillingFlowGraph
					initialNodes={flowGraph.nodes}
					initialEdges={flowGraph.edges}
					heightClass="h-[clamp(18rem,38vh,24rem)]"
				/>
			</div>
		</section>

		<!-- Stitch Recent Activity Table with Single-Row Expandable Details -->
		<section
			aria-label="Recent business activity"
			class="overflow-hidden rounded-card border border-outline-variant bg-surface"
		>
			<div
				class="flex flex-wrap items-center justify-between gap-gutter-md border-b border-outline-variant px-gutter-lg py-gutter-md"
			>
				<div>
					<h2 class="font-heading text-headline-md font-semibold text-on-surface">{tr('dashboard.recentActivity')}</h2>
					<p class="text-body-sm text-on-surface-variant">
						{tr('dashboard.recentSubtitle')}
					</p>
				</div>
				<span class="tabular-mono text-mono-sm text-on-surface-variant">
					{Math.min(invoices.length, 8)} / {invoices.length}
				</span>
			</div>

			<div class="overflow-x-auto">
				<table class="w-full border-collapse text-left">
					<thead class="border-b border-outline-variant bg-surface-container-low">
						<tr>
							<th scope="col" class="w-10 px-gutter-sm py-gutter-sm"><span class="sr-only">Expand</span></th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">{tr('dashboard.time')}</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">{tr('dashboard.type')}</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">{tr('dashboard.party')}</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">{tr('dashboard.amount')}</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">{tr('common.status')}</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-outline-variant">
						{#if loading}
							<tr>
								<td colspan={6} class="px-gutter-lg py-gutter-lg text-center text-body-sm text-on-surface-variant">
									{tr('dashboard.loadingActivity')}
								</td>
							</tr>
						{:else if invoices.length === 0}
							<tr>
								<td colspan={6} class="px-gutter-lg py-gutter-xl text-center text-body-sm text-on-surface-variant">
									{tr('dashboard.noInvoices')}
								</td>
							</tr>
						{:else}
							{#each invoices.slice(0, 8) as inv (inv.id)}
								{@const isOpen = expandedId === inv.id}
								{@const isReversedOriginal = reversedInvoiceIds.has(inv.id)}
								<tr
									class="transition-colors hover:bg-surface-container-low {isOpen
										? 'bg-surface-container-low'
										: ''}"
								>
									<td class="px-gutter-sm py-gutter-sm text-center">
										<button
											type="button"
											aria-expanded={isOpen}
											aria-label={`Toggle details for ${inv.partyName}`}
											onclick={() => toggleRow(inv.id)}
											class="inline-flex size-7 cursor-pointer items-center justify-center rounded-sm text-on-surface-variant hover:bg-surface-container hover:text-on-surface"
										>
											<ChevronRight
												class="size-4 transition-transform duration-150 {isOpen
													? 'rotate-90'
													: ''}"
												aria-hidden="true"
											/>
										</button>
									</td>
									<td class="tabular-mono px-gutter-md py-gutter-sm text-mono-sm text-on-surface-variant whitespace-nowrap">
										{formatDateTime(inv.createdAt)}
									</td>
									<td class="px-gutter-md py-gutter-sm text-body-sm text-on-surface whitespace-nowrap">
										{inv.reversalOfId ? tr('dashboard.reversal') : tr('dashboard.invoice')} ·
										<span class="tabular-mono text-mono-sm text-on-surface-variant">{inv.id.slice(0, 8).toUpperCase()}</span>
									</td>
									<td class="px-gutter-md py-gutter-sm text-body-md font-semibold text-on-surface">
										{inv.partyName}
									</td>
									<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-md font-semibold text-on-surface whitespace-nowrap">
										₹{formatMinorUnits(inv.grandTotalMinor)}
									</td>
									<td class="px-gutter-md py-gutter-sm">
										{#if isReversedOriginal}
											<Badge class="bg-warning-container text-on-warning-container">{tr('dashboard.reversed')}</Badge>
										{:else if inv.reversalOfId}
											<Badge class="bg-error-container text-on-error-container">{tr('dashboard.reversalEntry')}</Badge>
										{:else}
											<Badge class="bg-success-container text-on-success-container">{inv.status}</Badge>
										{/if}
									</td>
								</tr>
								{#if isOpen}
									<tr class="bg-surface-container-low">
										<td colspan={6} class="border-t border-outline-variant/60 px-gutter-xl py-gutter-md">
											<div class="flex flex-wrap items-center justify-between gap-gutter-md text-body-sm">
												<div class="flex flex-col gap-0.5">
													<span class="font-semibold text-on-surface">
														{tr('dashboard.invoice')} {inv.id.slice(0, 8).toUpperCase()} · {inv.partyName}
													</span>
													<span class="text-on-surface-variant">
														{formatDateTime(inv.createdAt)}
													</span>
												</div>
												<div class="tabular-mono flex flex-wrap items-center gap-gutter-md text-mono-sm text-on-surface-variant">
													<span>{tr('common.subtotal')}: ₹{formatMinorUnits(inv.subtotalMinor)}</span>
													<span>{tr('common.tax')}: ₹{formatMinorUnits(inv.taxTotalMinor)}</span>
													<a href="/billing" class="font-sans text-label-lg font-semibold text-primary hover:underline">
														{tr('dashboard.openInCounter')}
													</a>
												</div>
											</div>
										</td>
									</tr>
								{/if}
							{/each}
						{/if}
					</tbody>
				</table>
			</div>
		</section>
	</div>
</AppShell>
