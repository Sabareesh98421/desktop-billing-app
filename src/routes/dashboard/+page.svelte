<script lang="ts">
	import { onMount } from 'svelte';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import FileUp from '@lucide/svelte/icons/file-up';
	import AppShell from '$lib/components/app-shell.svelte';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import type { Invoice, Product } from '$lib/domain';
	import { listInvoices } from '$lib/features/billing';
	import { formatMinorUnits, getStockStatus, listProducts } from '$lib/features/inventory';

	let products = $state<Product[]>([]);
	let invoices = $state<Invoice[]>([]);
	let loading = $state(true);
	let offlineNotice = $state(false);
	let expandedId = $state<string | null>(null);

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
	<title>Dashboard · Desktop Billing</title>
</svelte:head>

<AppShell title="Dashboard" subtitle={todayLabel} currentPath="/dashboard">
	<div class="flex flex-col gap-gutter-lg">
		<!-- Page Header -->
		<div class="flex flex-wrap items-center justify-between gap-gutter-md">
			<div>
				<h1 class="font-heading text-headline-lg font-bold text-on-surface">Dashboard</h1>
				<p class="text-body-sm text-on-surface-variant">Local Workspace · {todayLabel}</p>
			</div>
			<div class="flex items-center gap-gutter-sm">
				<Button href="/inventory/import" variant="outline" size="sm" class="rounded-sm bg-surface">
					<FileUp class="size-4" /> Import Bill / File
				</Button>
			</div>
		</div>

		{#if offlineNotice}
			<div
				class="rounded-card border border-warning bg-warning-container p-gutter-md text-body-sm text-on-warning-container"
				role="status"
			>
				Preview mode: open the desktop app to view live SQLite sales and stock metrics.
			</div>
		{/if}

		<!-- Stitch Asymmetric Summary Row: 3 / 3 / 6 of 12 cols -->
		<section aria-label="Business summary" class="grid grid-cols-1 items-stretch gap-gutter-md md:grid-cols-12">
			<!-- Narrow Card 1: Today's Sales (3 cols) -->
			<article
				class="cascade-1 flex h-full flex-col justify-between gap-gutter-sm rounded-card border border-outline-variant bg-surface p-gutter-lg md:col-span-3"
			>
				<header class="flex items-center justify-between gap-gutter-xs">
					<h2 class="text-label-lg font-semibold text-on-surface-variant">Today's Sales</h2>
					<span
						class="tabular-mono rounded-sm bg-success-container px-1.5 py-0.5 text-mono-sm text-on-success-container"
					>
						{activeInvoiceCount} bills
					</span>
				</header>
				<div>
					<p class="tabular-mono text-mono-lg font-semibold text-on-surface">
						₹{formatMinorUnits(todaysSalesMinor)}
					</p>
					<p class="mt-1 text-body-sm text-on-surface-variant">
						Total posted: ₹{formatMinorUnits(postedTotalMinor)}
					</p>
				</div>
			</article>

			<!-- Narrow Card 2: Low Stock (3 cols) -->
			<article
				class="cascade-2 flex h-full flex-col justify-between gap-gutter-sm rounded-card border border-outline-variant bg-surface p-gutter-lg md:col-span-3"
			>
				<header class="flex items-center justify-between gap-gutter-xs">
					<h2 class="text-label-lg font-semibold text-on-surface-variant">Low Stock</h2>
					<span
						class="tabular-mono rounded-sm px-1.5 py-0.5 text-mono-sm {outOfStockCount > 0
							? 'bg-error-container text-on-error-container'
							: 'bg-warning-container text-on-warning-container'}"
					>
						{outOfStockCount} Out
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
						Review reorder list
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
						<h2 class="text-label-lg font-semibold text-on-surface-variant">Debtors & Credit</h2>
						<span
							class="rounded-sm bg-surface-container px-gutter-sm py-0.5 text-label-sm font-semibold text-on-surface-variant"
						>
							Ledger synced
						</span>
					</div>
					<a href="/debtors" class="text-label-lg font-semibold text-primary hover:underline">
						Open Debtors
					</a>
				</header>
				<div class="flex flex-wrap items-end justify-between gap-gutter-md">
					<div>
						<p class="tabular-mono text-mono-lg font-semibold text-on-surface">
							{reversedInvoiceIds.size} reversed · {activeInvoiceCount} settled
						</p>
						<p class="mt-1 text-body-sm text-on-surface-variant">
							Customer credit balances and 30-day overdue alerts will appear here as credit terms are recorded.
						</p>
					</div>
				</div>
			</article>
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
					<h2 class="font-heading text-headline-md font-semibold text-on-surface">Recent Activity</h2>
					<p class="text-body-sm text-on-surface-variant">
						Latest invoices — click any row to inspect tax breakdown and quick actions
					</p>
				</div>
				<span class="tabular-mono text-mono-sm text-on-surface-variant">
					Showing {Math.min(invoices.length, 8)} of {invoices.length}
				</span>
			</div>

			<div class="overflow-x-auto">
				<table class="w-full border-collapse text-left">
					<thead class="border-b border-outline-variant bg-surface-container-low">
						<tr>
							<th scope="col" class="w-10 px-gutter-sm py-gutter-sm"><span class="sr-only">Expand</span></th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">Time</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">Type</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">Party</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Amount</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">Status</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-outline-variant">
						{#if loading}
							<tr>
								<td colspan={6} class="px-gutter-lg py-gutter-lg text-center text-body-sm text-on-surface-variant">
									Loading activity…
								</td>
							</tr>
						{:else if invoices.length === 0}
							<tr>
								<td colspan={6} class="px-gutter-lg py-gutter-xl text-center text-body-sm text-on-surface-variant">
									No invoices yet. Press <kbd class="tabular-mono rounded-sm border border-outline-variant bg-surface-container px-1.5 py-0.5 text-mono-sm">Ctrl+B</kbd> or click <strong>Counter</strong> to create your first sale.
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
										{inv.reversalOfId ? 'Reversal' : 'Invoice'} ·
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
											<Badge class="bg-warning-container text-on-warning-container">Reversed</Badge>
										{:else if inv.reversalOfId}
											<Badge class="bg-error-container text-on-error-container">Reversal Entry</Badge>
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
														Invoice {inv.id.slice(0, 8).toUpperCase()} · {inv.partyName}
													</span>
													<span class="text-on-surface-variant">
														Recorded {formatDateTime(inv.createdAt)}
													</span>
												</div>
												<div class="tabular-mono flex flex-wrap items-center gap-gutter-md text-mono-sm text-on-surface-variant">
													<span>Subtotal: ₹{formatMinorUnits(inv.subtotalMinor)}</span>
													<span>Tax: ₹{formatMinorUnits(inv.taxTotalMinor)}</span>
													<a href="/billing" class="font-sans text-label-lg font-semibold text-primary hover:underline">
														Open in Counter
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
