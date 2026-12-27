<script lang="ts">
	import { onMount } from 'svelte';
	import Download from '@lucide/svelte/icons/download';
	import FileSpreadsheet from '@lucide/svelte/icons/file-spreadsheet';
	import FileText from '@lucide/svelte/icons/file-text';
	import Printer from '@lucide/svelte/icons/printer';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import AppShell from '$lib/components/app-shell.svelte';
	import MetricCharts from '$lib/components/metric-charts.svelte';
	import PaginationBar from '$lib/components/pagination-bar.svelte';
	import { paginateItems } from '$lib/components/pagination';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import type { Invoice, Product, StockMovement, TaxSettings } from '$lib/domain';
	import { downloadBlobFile, formatInvoiceDate, listInvoices } from '$lib/features/billing';
	import {
		formatMinorUnits,
		listAllStockMovements,
		listProducts
	} from '$lib/features/inventory';
	import {
		buildMonthlyReportCsv,
		buildMonthlyReportPdfBytes,
		buildMonthlyReportXlsxBytes,
		computeMonthlyReport,
		computeReportsAnalytics,
		formatMonthLabel,
		printMonthlyReport,
		recentMonthKeys,
		toMonthKey,
		type MonthlyReportOption
	} from '$lib/features/reports';
	import { defaultTaxSettings, getTaxSettings } from '$lib/features/settings';
	import { getAppLanguage, tr } from '$lib/i18n/state.svelte';

	let products = $state<Product[]>([]);
	let invoices = $state<Invoice[]>([]);
	let stockMovements = $state<StockMovement[]>([]);
	let taxSettings = $state<TaxSettings>(defaultTaxSettings());

	let reportOption = $state<MonthlyReportOption>('combined');
	let selectedMonth = $state<string>(toMonthKey(new Date()));
	let registerPage = $state(1);
	let registerPageSize = $state(15);
	let loading = $state(true);
	let offlineNotice = $state(false);
	let exportFeedback = $state('');

	const quickMonths = recentMonthKeys(new Date(), 3);

	let analytics = $derived(computeReportsAnalytics(products, invoices));
	let monthly = $derived(computeMonthlyReport(products, invoices, stockMovements, selectedMonth));
	let salesPageSlice = $derived(paginateItems(monthly.salesRows, registerPage, registerPageSize));
	let purchasePageSlice = $derived(paginateItems(monthly.purchaseRows, registerPage, registerPageSize));
	let combinedPageSlice = $derived(paginateItems(monthly.combinedRows, registerPage, registerPageSize));
	let activeRegisterCount = $derived(
		reportOption === 'sales'
			? monthly.salesRows.length
			: reportOption === 'purchase'
				? monthly.purchaseRows.length
				: monthly.combinedRows.length
	);
	let lang = $derived(getAppLanguage());

	let okPct = $derived(
		analytics.totalSkus > 0 ? Math.round((analytics.okCount / analytics.totalSkus) * 100) : 0
	);
	let lowPct = $derived(
		analytics.totalSkus > 0 ? Math.round((analytics.lowCount / analytics.totalSkus) * 100) : 0
	);
	let outPct = $derived(analytics.totalSkus > 0 ? Math.max(0, 100 - okPct - lowPct) : 0);

	onMount(() => {
		void load();
	});

	async function load() {
		loading = true;
		exportFeedback = '';
		const [prodRes, invRes, movRes, taxRes] = await Promise.all([
			listProducts(),
			listInvoices(),
			listAllStockMovements(),
			getTaxSettings()
		]);
		loading = false;
		if (!prodRes.ok || !invRes.ok) {
			offlineNotice = true;
			return;
		}
		offlineNotice = false;
		products = prodRes.data;
		invoices = invRes.data;
		stockMovements = movRes.ok ? movRes.data : [];
		if (taxRes.ok) taxSettings = taxRes.data;
	}

	function handleExportCsv() {
		const csv = buildMonthlyReportCsv(monthly, reportOption);
		const filename = `${reportOption}-report-${monthly.monthKey}.csv`;
		const ok = downloadBlobFile(csv, filename, 'text/csv;charset=utf-8');
		exportFeedback = ok ? `Downloaded ${filename}.` : 'Could not download CSV in this environment.';
	}

	function handleExportExcel() {
		const bytes = buildMonthlyReportXlsxBytes(monthly, reportOption, taxSettings.companyName);
		const filename = `${reportOption}-report-${monthly.monthKey}.xlsx`;
		const ok = downloadBlobFile(
			bytes,
			filename,
			'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
		);
		exportFeedback = ok
			? `Downloaded Excel workbook ${filename}.`
			: 'Could not download Excel file in this environment.';
	}

	function handleExportPdf() {
		const bytes = buildMonthlyReportPdfBytes(monthly, reportOption, taxSettings.companyName);
		const filename = `${reportOption}-report-${monthly.monthKey}.pdf`;
		const ok = downloadBlobFile(bytes, filename, 'application/pdf');
		exportFeedback = ok
			? `Downloaded offline PDF ${filename}.`
			: 'Could not download PDF in this environment.';
	}

	function handlePrintReport() {
		const ok = printMonthlyReport(monthly, reportOption, taxSettings.companyName);
		exportFeedback = ok
			? `Opened print dialog for ${monthly.monthLabel} (${reportOption}).`
			: 'Print dialog unavailable in this environment.';
	}
</script>

<svelte:head>
	<title>{tr('nav.reports')} · SVP</title>
</svelte:head>

<AppShell title={tr('nav.reports')} subtitle={tr('nav.reports')} currentPath="/reports">
	<div class="flex flex-col gap-gutter-lg">
		<!-- Page Header -->
		<div class="flex flex-wrap items-center justify-between gap-gutter-md">
			<div>
				<h1 class="font-heading text-headline-lg font-bold text-on-surface">
					{tr('nav.reports')}
				</h1>
				<p class="text-body-sm text-on-surface-variant">
					{lang === 'ta'
						? 'மாதாந்திர விற்பனை, கொள்முதல் மற்றும் ஒருங்கிணைந்த அறிக்கைகள்'
						: 'Monthly Sales, Purchase, and Combined reports from live SQLite records'}
				</p>
			</div>

			<div class="flex flex-wrap items-center gap-gutter-sm">
				<Button
					type="button"
					size="sm"
					class="rounded-sm"
					onclick={handleExportPdf}
				>
					<FileText class="size-4" /> Download PDF
				</Button>
				<Button
					type="button"
					size="sm"
					variant="outline"
					class="rounded-sm bg-surface"
					onclick={handleExportExcel}
				>
					<FileSpreadsheet class="size-4" /> Download Excel (.xlsx)
				</Button>
				<Button
					type="button"
					size="sm"
					variant="outline"
					class="rounded-sm bg-surface"
					onclick={handleExportCsv}
				>
					<Download class="size-4" /> Download CSV
				</Button>
				<Button
					type="button"
					size="sm"
					variant="outline"
					class="rounded-sm bg-surface"
					onclick={handlePrintReport}
				>
					<Printer class="size-4" /> Print
				</Button>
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
		</div>

		{#if offlineNotice}
			<div
				class="rounded-card border border-warning bg-warning-container p-gutter-md text-body-sm text-on-warning-container"
				role="status"
			>
				{tr('common.previewMode')}
			</div>
		{/if}

		{#if exportFeedback}
			<div
				class="rounded-card border border-primary/30 bg-primary-tint/50 px-gutter-md py-gutter-sm text-body-sm text-on-primary-tint"
				role="status"
			>
				{exportFeedback}
			</div>
		{/if}

		<!-- Monthly Report Selector: 3 Distinct Options + Month Picker -->
		<section
			aria-label="Monthly report controls"
			class="flex flex-col justify-between gap-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-md lg:flex-row lg:items-center"
		>
			<div class="flex flex-wrap items-center gap-gutter-sm">
				<span class="text-label-sm font-semibold text-on-surface-variant uppercase">
					Report Option
				</span>
				<div
					class="inline-flex rounded-sm border border-outline-variant bg-surface-container-low p-0.5"
					role="group"
					aria-label="Monthly report type"
				>
					{#each [
						{ id: 'sales', label: 'Sales Report' },
						{ id: 'purchase', label: 'Purchase Report' },
						{ id: 'combined', label: 'Combined Report' }
					] as opt (opt.id)}
						<button
							type="button"
							aria-pressed={reportOption === opt.id}
							onclick={() => {
								reportOption = opt.id as MonthlyReportOption;
								registerPage = 1;
							}}
							class="cursor-pointer rounded-sm px-gutter-md py-1.5 text-label-sm font-semibold transition-colors {reportOption ===
							opt.id
								? 'bg-primary text-on-primary'
								: 'text-on-surface-variant hover:bg-surface hover:text-on-surface'}"
						>
							{opt.label}
						</button>
					{/each}
				</div>
			</div>

			<div class="flex flex-wrap items-center gap-gutter-sm">
				<label for="report-month-input" class="text-label-sm font-semibold text-on-surface-variant uppercase">
					Month
				</label>
				<input
					id="report-month-input"
					type="month"
					bind:value={selectedMonth}
					onchange={() => (registerPage = 1)}
					class="tabular-mono h-9 rounded-sm border border-outline-variant bg-surface px-gutter-sm text-mono-sm text-on-surface focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
				/>
				<div class="flex flex-wrap items-center gap-1">
					{#each quickMonths as mk (mk)}
						<button
							type="button"
							onclick={() => {
								selectedMonth = mk;
								registerPage = 1;
							}}
							class="cursor-pointer rounded-sm border px-2 py-1 text-label-sm font-medium transition-colors {selectedMonth ===
							mk
								? 'border-primary bg-primary-tint text-on-primary-tint'
								: 'border-outline-variant bg-surface-container-low text-on-surface-variant hover:text-on-surface'}"
						>
							{formatMonthLabel(mk, true)}
						</button>
					{/each}
				</div>
			</div>
		</section>

		<!-- Selected Month KPI Strip (adapts to Sales / Purchase / Combined) -->
		<section aria-label="Monthly report summary" class="grid grid-cols-1 gap-gutter-md sm:grid-cols-2 lg:grid-cols-4">
			{#if reportOption === 'sales'}
				<article class="rounded-card border border-outline-variant bg-surface p-gutter-md">
					<p class="text-label-sm font-semibold text-on-surface-variant uppercase">
						{monthly.monthLabel} Sales
					</p>
					<p class="tabular-mono mt-1 text-mono-lg font-semibold text-on-surface">
						₹{formatMinorUnits(monthly.salesTotalMinor)}
					</p>
					<p class="mt-0.5 text-label-sm text-on-surface-variant">
						{monthly.salesCount} posted bills
					</p>
				</article>
				<article class="rounded-card border border-outline-variant bg-surface p-gutter-md">
					<p class="text-label-sm font-semibold text-on-surface-variant uppercase">Taxable Subtotal</p>
					<p class="tabular-mono mt-1 text-mono-lg font-semibold text-on-surface">
						₹{formatMinorUnits(monthly.salesTaxableMinor)}
					</p>
					<p class="mt-0.5 text-label-sm text-on-surface-variant">Before GST</p>
				</article>
				<article class="rounded-card border border-outline-variant bg-surface p-gutter-md">
					<p class="text-label-sm font-semibold text-on-surface-variant uppercase">GST Collected</p>
					<p class="tabular-mono mt-1 text-mono-lg font-semibold text-primary">
						₹{formatMinorUnits(monthly.salesTaxMinor)}
					</p>
					<p class="mt-0.5 text-label-sm text-on-surface-variant">SGST + CGST / IGST</p>
				</article>
				<article class="rounded-card border border-outline-variant bg-surface p-gutter-md">
					<p class="text-label-sm font-semibold text-on-surface-variant uppercase">Average Bill Value</p>
					<p class="tabular-mono mt-1 text-mono-lg font-semibold text-on-surface">
						₹{formatMinorUnits(
							monthly.salesCount > 0
								? Math.floor(
										(monthly.salesTotalMinor + Math.floor(monthly.salesCount / 2)) /
											monthly.salesCount
									)
								: 0
						)}
					</p>
					<p class="mt-0.5 text-label-sm text-on-surface-variant">Per invoice in {monthly.monthKey}</p>
				</article>
			{:else if reportOption === 'purchase'}
				<article class="rounded-card border border-outline-variant bg-surface p-gutter-md">
					<p class="text-label-sm font-semibold text-on-surface-variant uppercase">
						{monthly.monthLabel} Purchases
					</p>
					<p class="tabular-mono mt-1 text-mono-lg font-semibold text-on-surface">
						₹{formatMinorUnits(monthly.purchaseTotalMinor)}
					</p>
					<p class="mt-0.5 text-label-sm text-on-surface-variant">
						Valued from stock receipts & bill imports
					</p>
				</article>
				<article class="rounded-card border border-outline-variant bg-surface p-gutter-md">
					<p class="text-label-sm font-semibold text-on-surface-variant uppercase">Purchase Receipts</p>
					<p class="tabular-mono mt-1 text-mono-lg font-semibold text-primary">
						{monthly.purchaseCount}
					</p>
					<p class="mt-0.5 text-label-sm text-on-surface-variant">Excludes invoice reversals</p>
				</article>
				<article class="rounded-card border border-outline-variant bg-surface p-gutter-md">
					<p class="text-label-sm font-semibold text-on-surface-variant uppercase">Units Purchased</p>
					<p class="tabular-mono mt-1 text-mono-lg font-semibold text-on-surface">
						+{monthly.purchaseUnits}
					</p>
					<p class="mt-0.5 text-label-sm text-on-surface-variant">Total stock inward qty</p>
				</article>
				<article class="rounded-card border border-outline-variant bg-surface p-gutter-md">
					<p class="text-label-sm font-semibold text-on-surface-variant uppercase">Current Stock Value</p>
					<p class="tabular-mono mt-1 text-mono-lg font-semibold text-on-surface">
						₹{formatMinorUnits(analytics.stockValueMinor)}
					</p>
					<p class="mt-0.5 text-label-sm text-on-surface-variant">{analytics.totalSkus} active SKUs</p>
				</article>
			{:else}
				<article class="rounded-card border border-outline-variant bg-surface p-gutter-md">
					<p class="text-label-sm font-semibold text-on-surface-variant uppercase">
						{monthly.monthLabel} Sales
					</p>
					<p class="tabular-mono mt-1 text-mono-lg font-semibold text-success">
						₹{formatMinorUnits(monthly.salesTotalMinor)}
					</p>
					<p class="mt-0.5 text-label-sm text-on-surface-variant">{monthly.salesCount} bills</p>
				</article>
				<article class="rounded-card border border-outline-variant bg-surface p-gutter-md">
					<p class="text-label-sm font-semibold text-on-surface-variant uppercase">
						{monthly.monthLabel} Purchases
					</p>
					<p class="tabular-mono mt-1 text-mono-lg font-semibold text-primary">
						₹{formatMinorUnits(monthly.purchaseTotalMinor)}
					</p>
					<p class="mt-0.5 text-label-sm text-on-surface-variant">
						{monthly.purchaseCount} receipts · +{monthly.purchaseUnits} units
					</p>
				</article>
				<article class="rounded-card border border-outline-variant bg-surface p-gutter-md">
					<p class="text-label-sm font-semibold text-on-surface-variant uppercase">
						Net Flow (Sales − Purchases)
					</p>
					<p
						class="tabular-mono mt-1 text-mono-lg font-semibold {monthly.netCashflowMinor >= 0
							? 'text-success'
							: 'text-error'}"
					>
						{monthly.netCashflowMinor < 0 ? '-' : ''}₹{formatMinorUnits(Math.abs(monthly.netCashflowMinor))}
					</p>
					<p class="mt-0.5 text-label-sm text-on-surface-variant">Monthly trading margin</p>
				</article>
				<article class="rounded-card border border-outline-variant bg-surface p-gutter-md">
					<p class="text-label-sm font-semibold text-on-surface-variant uppercase">Monthly GST Collected</p>
					<p class="tabular-mono mt-1 text-mono-lg font-semibold text-on-surface">
						₹{formatMinorUnits(monthly.salesTaxMinor)}
					</p>
					<p class="mt-0.5 text-label-sm text-on-surface-variant">
						Taxable: ₹{formatMinorUnits(monthly.salesTaxableMinor)}
					</p>
				</article>
			{/if}
		</section>

		<!-- 6-Month Comparison Table -->
		<section class="overflow-hidden rounded-card border border-outline-variant bg-surface">
			<div class="flex flex-wrap items-center justify-between gap-gutter-sm border-b border-outline-variant px-gutter-lg py-gutter-md">
				<h2 class="font-heading text-headline-md font-semibold text-on-surface">
					6-Month Summary (Ending {monthly.monthLabel})
				</h2>
				<span class="text-body-sm text-on-surface-variant">Click any month row to inspect its ledger</span>
			</div>
			<div class="overflow-x-auto">
				<table class="w-full border-collapse text-left">
					<thead class="border-b border-outline-variant bg-surface-container-low">
						<tr>
							<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">Month</th>
							{#if reportOption !== 'purchase'}
								<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Sales Bills</th>
								<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Sales Total</th>
							{/if}
							{#if reportOption !== 'sales'}
								<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Purchase Receipts</th>
								<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Purchase Total</th>
							{/if}
							{#if reportOption === 'combined'}
								<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Net Flow</th>
							{/if}
						</tr>
					</thead>
					<tbody class="divide-y divide-outline-variant">
						{#each monthly.sixMonthSeries as pt (pt.monthKey)}
							<tr
								onclick={() => {
									selectedMonth = pt.monthKey;
									registerPage = 1;
								}}
								class="cursor-pointer transition-colors hover:bg-surface-container-low {pt.monthKey ===
								monthly.monthKey
									? 'bg-primary-tint/35 font-semibold'
									: ''}"
							>
								<td class="px-gutter-md py-gutter-sm text-body-md text-on-surface">
									{pt.label}
									{#if pt.monthKey === monthly.monthKey}
										<Badge class="ml-2 bg-primary-tint text-on-primary-tint">Selected</Badge>
									{/if}
								</td>
								{#if reportOption !== 'purchase'}
									<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-sm text-on-surface-variant">
										{pt.salesCount}
									</td>
									<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-md text-on-surface">
										₹{formatMinorUnits(pt.salesMinor)}
									</td>
								{/if}
								{#if reportOption !== 'sales'}
									<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-sm text-on-surface-variant">
										{pt.purchaseCount}
									</td>
									<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-md text-on-surface">
										₹{formatMinorUnits(pt.purchaseMinor)}
									</td>
								{/if}
								{#if reportOption === 'combined'}
									<td
										class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-md {pt.netMinor >= 0
											? 'text-success'
											: 'text-error'}"
									>
										{pt.netMinor < 0 ? '-' : ''}₹{formatMinorUnits(Math.abs(pt.netMinor))}
									</td>
								{/if}
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>

		<!-- Detailed Monthly Transactions Table (3 distinct views) -->
		<section class="overflow-hidden rounded-card border border-outline-variant bg-surface">
			<div class="flex flex-wrap items-center justify-between gap-gutter-sm border-b border-outline-variant px-gutter-lg py-gutter-md">
				<h2 class="font-heading text-headline-md font-semibold text-on-surface">
					{#if reportOption === 'sales'}
						{monthly.monthLabel} · Sales Register ({monthly.salesRows.length})
					{:else if reportOption === 'purchase'}
						{monthly.monthLabel} · Purchase & Stock-In Register ({monthly.purchaseRows.length})
					{:else}
						{monthly.monthLabel} · Combined Sales & Purchase Ledger ({monthly.combinedRows.length})
					{/if}
				</h2>
			</div>

			<div class="overflow-x-auto">
				{#if reportOption === 'sales'}
					<table class="w-full border-collapse text-left">
						<thead class="border-b border-outline-variant bg-surface-container-low">
							<tr>
								<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">Date</th>
								<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">Bill No</th>
								<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">Customer</th>
								<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Items</th>
								<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Taxable</th>
								<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">GST</th>
								<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Total</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-outline-variant">
							{#if monthly.salesRows.length === 0}
								<tr>
									<td colspan={7} class="px-gutter-lg py-gutter-lg text-center text-body-sm text-on-surface-variant">
										No posted sales invoices in {monthly.monthLabel}.
									</td>
								</tr>
							{:else}
								{#each salesPageSlice.items as row (row.id)}
									<tr class="hover:bg-surface-container-low">
										<td class="tabular-mono px-gutter-md py-gutter-sm text-mono-sm text-on-surface-variant">
											{formatInvoiceDate(row.dateIso)}
										</td>
										<td class="tabular-mono px-gutter-md py-gutter-sm text-mono-sm font-semibold text-on-surface">
											{row.billNo}
										</td>
										<td class="px-gutter-md py-gutter-sm text-body-md text-on-surface">{row.partyName}</td>
										<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-sm text-on-surface-variant">
											{row.itemCount}
										</td>
										<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-sm text-on-surface">
											₹{formatMinorUnits(row.subtotalMinor)}
										</td>
										<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-sm text-on-surface-variant">
											₹{formatMinorUnits(row.taxMinor)}
										</td>
										<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-md font-semibold text-on-surface">
											₹{formatMinorUnits(row.totalMinor)}
										</td>
									</tr>
								{/each}
							{/if}
						</tbody>
					</table>
				{:else if reportOption === 'purchase'}
					<table class="w-full border-collapse text-left">
						<thead class="border-b border-outline-variant bg-surface-container-low">
							<tr>
								<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">Date</th>
								<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">Product</th>
								<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">Source / Reason</th>
								<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Qty</th>
								<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Rate</th>
								<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Total</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-outline-variant">
							{#if monthly.purchaseRows.length === 0}
								<tr>
									<td colspan={6} class="px-gutter-lg py-gutter-lg text-center text-body-sm text-on-surface-variant">
										No stock purchases or bill imports recorded in {monthly.monthLabel}.
									</td>
								</tr>
							{:else}
								{#each purchasePageSlice.items as row (row.id)}
									<tr class="hover:bg-surface-container-low">
										<td class="tabular-mono px-gutter-md py-gutter-sm text-mono-sm text-on-surface-variant">
											{formatInvoiceDate(row.dateIso)}
										</td>
										<td class="px-gutter-md py-gutter-sm">
											<div class="text-body-md font-medium text-on-surface">{row.name}</div>
											<div class="tabular-mono text-mono-sm text-on-surface-variant">{row.sku}</div>
										</td>
										<td class="px-gutter-md py-gutter-sm text-body-sm text-on-surface-variant">{row.reason}</td>
										<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-sm text-success">
											+{row.quantity} {row.unit}
										</td>
										<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-sm text-on-surface">
											₹{formatMinorUnits(row.unitPriceMinor)}
										</td>
										<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-md font-semibold text-on-surface">
											₹{formatMinorUnits(row.totalMinor)}
										</td>
									</tr>
								{/each}
							{/if}
						</tbody>
					</table>
				{:else}
					<table class="w-full border-collapse text-left">
						<thead class="border-b border-outline-variant bg-surface-container-low">
							<tr>
								<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">Type</th>
								<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">Date</th>
								<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">Reference</th>
								<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">Customer / Product</th>
								<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Qty</th>
								<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Amount</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-outline-variant">
							{#if monthly.combinedRows.length === 0}
								<tr>
									<td colspan={6} class="px-gutter-lg py-gutter-lg text-center text-body-sm text-on-surface-variant">
										No sales or purchases recorded in {monthly.monthLabel}.
									</td>
								</tr>
							{:else}
								{#each combinedPageSlice.items as row (row.id)}
									<tr class="hover:bg-surface-container-low">
										<td class="px-gutter-md py-gutter-sm">
											{#if row.kind === 'sale'}
												<Badge class="bg-success-container text-on-success-container">SALE</Badge>
											{:else}
												<Badge class="bg-primary-tint text-on-primary-tint">PURCHASE</Badge>
											{/if}
										</td>
										<td class="tabular-mono px-gutter-md py-gutter-sm text-mono-sm text-on-surface-variant">
											{formatInvoiceDate(row.dateIso)}
										</td>
										<td class="tabular-mono px-gutter-md py-gutter-sm text-mono-sm font-semibold text-on-surface">
											{row.reference}
										</td>
										<td class="px-gutter-md py-gutter-sm text-body-md text-on-surface">
											{row.partyOrItem}
										</td>
										<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-sm text-on-surface-variant">
											{row.quantityLabel}
										</td>
										<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-md font-semibold text-on-surface">
											₹{formatMinorUnits(row.amountMinor)}
										</td>
									</tr>
								{/each}
							{/if}
						</tbody>
					</table>
				{/if}
			</div>
			<PaginationBar
				totalItems={activeRegisterCount}
				bind:page={registerPage}
				bind:pageSize={registerPageSize}
				pageSizes={[10, 15, 25, 50]}
				itemLabel="records"
			/>
		</section>

		<!-- Overall Sales Trend & Top SKUs Metric Charts -->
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
			<PaginationBar
				totalItems={activeRegisterCount}
				bind:page={registerPage}
				bind:pageSize={registerPageSize}
				pageSizes={[10, 15, 25, 50]}
				itemLabel="records"
			/>
		</section>
	</div>
</AppShell>
