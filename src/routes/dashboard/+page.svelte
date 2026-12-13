<script lang="ts">
	import { onMount } from 'svelte';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import FileUp from '@lucide/svelte/icons/file-up';
	import Package from '@lucide/svelte/icons/package';
	import ReceiptText from '@lucide/svelte/icons/receipt-text';
	import Settings from '@lucide/svelte/icons/settings';
	import AppShell from '$lib/components/app-shell.svelte';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import {
		Table,
		TableBody,
		TableCell,
		TableHead,
		TableHeader,
		TableRow
	} from '$lib/components/ui/table';
	import type { Invoice, Product } from '$lib/domain';
	import { listInvoices } from '$lib/features/billing';
	import { formatMinorUnits, getStockStatus, listProducts } from '$lib/features/inventory';

	let products = $state<Product[]>([]);
	let invoices = $state<Invoice[]>([]);
	let offlineNotice = $state(false);

	let todaysSalesMinor = $derived.by(() => {
		const today = new Date().toISOString().slice(0, 10);
		return invoices
			.filter((inv) => inv.createdAt.startsWith(today))
			.reduce((sum, inv) => sum + inv.grandTotalMinor, 0);
	});

	let lowStockCount = $derived(
		products.filter((p) => getStockStatus(p) !== 'OK').length
	);

	let activeInvoiceCount = $derived(
		invoices.filter((inv) => inv.status === 'posted' && !inv.reversalOfId).length
	);

	onMount(() => {
		void load();
	});

	async function load() {
		const [prodRes, invRes] = await Promise.all([listProducts(), listInvoices()]);
		if (!prodRes.ok || !invRes.ok) {
			offlineNotice = true;
			return;
		}
		products = prodRes.data;
		invoices = invRes.data;
	}
</script>

<svelte:head>
	<title>Dashboard · Desktop Billing</title>
</svelte:head>

<AppShell title="Dashboard" subtitle="Today's overview at a glance" currentPath="/dashboard">
	<div class="space-y-gutter-lg">
		<div class="flex flex-col gap-gutter-md sm:flex-row sm:items-end sm:justify-between">
			<div>
				<h1 class="font-heading text-headline-lg font-bold text-on-surface">Dashboard</h1>
				<p class="mt-gutter-xs text-body-sm text-on-surface-variant">
					Today's sales, low-stock alerts, and quick billing actions.
				</p>
			</div>
			<div class="flex flex-wrap gap-gutter-sm">
				<Button href="/billing" class="rounded-sm">
					<ReceiptText /> Billing Counter
				</Button>
				<Button href="/inventory/import" variant="outline" class="rounded-sm">
					<FileUp /> Import Inventory
				</Button>
			</div>
		</div>

		{#if offlineNotice}
			<div class="rounded-card border border-warning bg-warning-container p-gutter-md text-body-sm text-on-warning-container" role="status">
				Preview mode: open the desktop app to view live SQLite sales and stock metrics.
			</div>
		{/if}

		<!-- Stitch: One Dashboard, Three Numbers -->
		<div class="grid gap-gutter-md sm:grid-cols-3">
			<a
				href="/billing"
				class="block rounded-card border border-outline-variant bg-surface p-gutter-lg transition-colors hover:border-primary hover:bg-surface-container-low"
			>
				<p class="text-label-lg text-on-surface-variant">Today's Sales</p>
				<p class="tabular-mono mt-gutter-sm text-mono-lg font-semibold text-on-surface">
					₹{formatMinorUnits(todaysSalesMinor)}
				</p>
				<p class="mt-gutter-xs text-body-sm text-on-surface-variant">
					{activeInvoiceCount} posted invoices
				</p>
			</a>

			<a
				href="/"
				class="block rounded-card border border-outline-variant bg-surface p-gutter-lg transition-colors hover:border-primary hover:bg-surface-container-low"
			>
				<p class="text-label-lg text-on-surface-variant">Low / Out of Stock</p>
				<p class="tabular-mono mt-gutter-sm text-mono-lg font-semibold {lowStockCount > 0 ? 'text-warning' : 'text-success'}">
					{lowStockCount} SKUs
				</p>
				<p class="mt-gutter-xs text-body-sm text-on-surface-variant">
					{products.length} total items in catalog
				</p>
			</a>

			<a
				href="/settings"
				class="block rounded-card border border-outline-variant bg-surface p-gutter-lg transition-colors hover:border-primary hover:bg-surface-container-low"
			>
				<p class="text-label-lg text-on-surface-variant">Tax & Alert Rules</p>
				<p class="mt-gutter-sm font-heading text-headline-md font-semibold text-primary">
					SGST · CGST · IGST
				</p>
				<p class="mt-gutter-xs flex items-center gap-gutter-xs text-body-sm text-on-surface-variant">
					<Settings class="size-3.5" /> Configure GST & Alerts
				</p>
			</a>
		</div>

		<!-- Recent Activity -->
		<section class="rounded-card border border-outline-variant bg-surface p-gutter-lg space-y-gutter-md">
			<div class="flex items-center justify-between gap-gutter-sm">
				<h2 class="font-heading text-headline-md font-semibold text-on-surface">Recent Billing Activity</h2>
				<Button href="/billing" variant="ghost" size="sm" class="rounded-sm">
					Open Counter <ArrowRight class="size-4" />
				</Button>
			</div>
			<Table>
				<TableHeader class="bg-surface-container-low">
					<TableRow>
						<TableHead>Customer</TableHead>
						<TableHead>Status</TableHead>
						<TableHead class="text-right">Amount</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{#if invoices.length === 0}
						<TableRow>
							<TableCell colspan={3} class="py-gutter-lg text-center text-body-sm text-on-surface-variant">
								No invoices yet. Create your first sale in the Billing Counter.
							</TableCell>
						</TableRow>
					{:else}
						{#each invoices.slice(0, 6) as inv (inv.id)}
							<TableRow>
								<TableCell class="font-medium">{inv.partyName}</TableCell>
								<TableCell>
									<Badge class={inv.status === 'posted' ? 'bg-success-container text-on-success-container' : 'bg-error-container text-on-error-container'}>
										{inv.status}
									</Badge>
								</TableCell>
								<TableCell class="tabular-mono text-right font-semibold">
									₹{formatMinorUnits(inv.grandTotalMinor)}
								</TableCell>
							</TableRow>
						{/each}
					{/if}
				</TableBody>
			</Table>
		</section>
	</div>
</AppShell>
