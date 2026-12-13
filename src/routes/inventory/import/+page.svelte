<script lang="ts">
	import { onMount } from 'svelte';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import CheckCircle2 from '@lucide/svelte/icons/check-circle-2';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import FileSpreadsheet from '@lucide/svelte/icons/file-spreadsheet';
	import FileUp from '@lucide/svelte/icons/file-up';
	import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import X from '@lucide/svelte/icons/x';
	import AppShell from '$lib/components/app-shell.svelte';
	import { appConfig } from '$lib/config';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import type { Product } from '$lib/domain';
	import { tr } from '$lib/i18n/state.svelte';
	import { loadPageState, savePageState } from '$lib/state/persist';
	import { tryAsync } from '$lib/errors';
	import {
		adjustStock,
		createProduct,
		formatMinorUnits,
		listProducts
	} from '$lib/features/inventory';
	import {
		analyzeImportMatrix,
		parseCsvMatrix,
		parseMoneyToMinor,
		parseXlsxMatrix,
		type CanonicalColumn,
		type ExtractedImportRow,
		type ImportAnalysis
	} from '$lib/features/inventory/import-engine';

	const COLUMN_OPTIONS: { value: CanonicalColumn; label: string }[] = [
		{ value: 'sku', label: 'SKU / Code' },
		{ value: 'name', label: 'Product Name' },
		{ value: 'category', label: 'Category' },
		{ value: 'unit', label: 'Unit' },
		{ value: 'qty', label: 'Qty / Stock' },
		{ value: 'unitCost', label: 'Unit Cost' },
		{ value: 'sellPrice', label: 'Sell Price' },
		{ value: 'taxRate', label: 'GST %' },
		{ value: 'reorderLevel', label: 'Reorder Level' },
		{ value: 'lineTotal', label: 'Line Total' },
		{ value: 'ignore', label: 'Ignore' }
	];

	const PAGE_SIZE = 8;

	let existingProducts = $state<Product[]>([]);
	let rawMatrix = $state<string[][]>([]);
	let columnOverrides = $state<Record<number, CanonicalColumn>>({});
	let analysis = $state<ImportAnalysis | null>(null);
	let rows = $state<ExtractedImportRow[]>([]);
	let expandedRowId = $state<string | null>(null);
	let showSchemaMapper = $state(false);
	let pageIndex = $state(0);
	let stateHydrated = $state(false);

	let fileName = $state('');
	let fileSizeLabel = $state('');
	let fileError = $state('');
	let parsing = $state(false);
	let importing = $state(false);
	let importResult = $state('');

	let supplierName = $state('');
	let billRef = $state('');
	let billDate = $state(
		new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).format(
			new Date()
		)
	);

	let activeRows = $derived(rows.filter((r) => !r.skipped));
	let matchedCount = $derived(activeRows.filter((r) => r.dbMatch === 'matched').length);
	let newCount = $derived(activeRows.filter((r) => r.dbMatch === 'new').length);
	let reviewCount = $derived(activeRows.filter((r) => r.dbMatch === 'review').length);
	let billTotalMinor = $derived(activeRows.reduce((sum, r) => sum + r.lineTotalMinor, 0));

	let totalPages = $derived(Math.max(1, Math.ceil(activeRows.length / PAGE_SIZE)));
	let pagedRows = $derived(
		activeRows.slice(pageIndex * PAGE_SIZE, (pageIndex + 1) * PAGE_SIZE)
	);

	$effect(() => {
		if (!stateHydrated) return;
		savePageState('import', {
			supplierName,
			billRef,
			billDate,
			showSchemaMapper,
			fileName,
			fileSizeLabel,
			rows,
			analysis,
			pageIndex
		});
	});

	onMount(() => {
		const saved = loadPageState<{
			supplierName: string;
			billRef: string;
			billDate: string;
			showSchemaMapper: boolean;
			fileName: string;
			fileSizeLabel: string;
			rows: ExtractedImportRow[];
			analysis: ImportAnalysis | null;
			pageIndex: number;
		}>('import', {
			supplierName: '',
			billRef: '',
			billDate,
			showSchemaMapper: false,
			fileName: '',
			fileSizeLabel: '',
			rows: [],
			analysis: null,
			pageIndex: 0
		});
		supplierName = saved.supplierName;
		billRef = saved.billRef;
		if (saved.billDate) billDate = saved.billDate;
		showSchemaMapper = saved.showSchemaMapper;
		fileName = saved.fileName;
		fileSizeLabel = saved.fileSizeLabel;
		rows = Array.isArray(saved.rows) ? saved.rows : [];
		analysis = saved.analysis;
		pageIndex = saved.pageIndex;
		stateHydrated = true;
		void loadExistingProducts();
	});

	async function loadExistingProducts() {
		const res = await listProducts();
		if (res.ok) existingProducts = res.data;
	}

	function rebuildAnalysis() {
		if (rawMatrix.length === 0) return;
		const next = analyzeImportMatrix(rawMatrix, existingProducts, columnOverrides);
		analysis = next;
		rows = next.rows;
		pageIndex = 0;
	}

	function updateColumnMapping(colIdx: number, mapped: CanonicalColumn) {
		columnOverrides = { ...columnOverrides, [colIdx]: mapped };
		rebuildAnalysis();
	}

	async function handleFileSelect(event: Event) {
		fileError = '';
		importResult = '';
		rows = [];
		analysis = null;
		rawMatrix = [];
		columnOverrides = {};

		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;

		if (file.size > appConfig.storage.maxImportFileBytes) {
			fileError = 'File exceeds the 10 MB security size limit.';
			return;
		}
		fileName = file.name;
		fileSizeLabel =
			file.size >= 1024 * 1024
				? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
				: `${Math.max(1, Math.round(file.size / 1024))} KB`;

		const lower = file.name.toLowerCase();
		parsing = true;

		if (lower.endsWith('.csv')) {
			const res = await tryAsync(() => file.text());
			parsing = false;
			if (!res.ok) {
				fileError = 'Could not read CSV file.';
				return;
			}
			rawMatrix = parseCsvMatrix(res.data);
		} else if (lower.endsWith('.xlsx')) {
			const res = await tryAsync(async () => {
				const buf = await file.arrayBuffer();
				return parseXlsxMatrix(new Uint8Array(buf));
			});
			parsing = false;
			if (!res.ok) {
				fileError = `Could not parse Excel (.xlsx) file: ${res.error.message}`;
				return;
			}
			rawMatrix = res.data;
		} else {
			parsing = false;
			fileError =
				'Excel (.xlsx) and CSV files parse instantly offline. PDF and bill-photo OCR parsers are tracked in Issue #5.';
			return;
		}

		if (rawMatrix.length < 2) {
			fileError = 'Spreadsheet must include a header row and at least one product row.';
			return;
		}
		rebuildAnalysis();
	}

	function updateRowField(
		id: string,
		field: 'name' | 'qty' | 'unitCost' | 'sellPrice',
		raw: string
	) {
		rows = rows.map((r) => {
			if (r.id !== id) return r;
			if (field === 'name') {
				const name = raw.trim();
				const warning = !name ? 'Missing product name' : r.sellPriceMinor <= 0 ? 'Confirm selling price before commit' : null;
				return {
					...r,
					name: raw,
					warning,
					dbMatch: warning ? 'review' : r.matchedProductId ? 'matched' : 'new'
				};
			}
			if (field === 'qty') {
				const qty = Math.max(0, Math.min(1_000_000, Math.trunc(Number(raw) || 0)));
				const base = r.unitCostMinor > 0 ? r.unitCostMinor : r.sellPriceMinor;
				return { ...r, qty, lineTotalMinor: base * qty };
			}
			const minor = parseMoneyToMinor(raw);
			if (minor === null) return r;
			if (field === 'unitCost') {
				return { ...r, unitCostMinor: minor, lineTotalMinor: minor * Math.max(r.qty, 1) };
			}
			const warning = !r.name.trim() ? 'Missing product name' : minor <= 0 ? 'Confirm selling price before commit' : null;
			return {
				...r,
				sellPriceMinor: minor,
				warning,
				dbMatch: warning ? 'review' : r.matchedProductId ? 'matched' : 'new'
			};
		});
	}

	function skipRow(id: string) {
		rows = rows.map((r) => (r.id === id ? { ...r, skipped: true } : r));
		const remaining = rows.filter((r) => !r.skipped).length;
		const maxPage = Math.max(0, Math.ceil(remaining / PAGE_SIZE) - 1);
		if (pageIndex > maxPage) pageIndex = maxPage;
	}

	async function commitImport() {
		if (importing || activeRows.length === 0) return;
		importing = true;
		fileError = '';
		importResult = '';

		let created = 0;
		let restocked = 0;
		let failed = 0;
		const createdSkuIds = new Map<string, string>();
		const reason = billRef.trim()
			? `Bill import (${billRef.trim()}${supplierName.trim() ? ` · ${supplierName.trim()}` : ''})`
			: `File import (${fileName || 'spreadsheet'})`;

		for (const row of activeRows) {
			if (row.dbMatch === 'review') {
				failed++;
				continue;
			}
			const existingId = row.matchedProductId ?? createdSkuIds.get(row.sku) ?? null;
			if (existingId) {
				if (row.qty > 0) {
					const adj = await adjustStock({
						productId: existingId,
						quantityDelta: row.qty,
						reason
					});
					if (adj.ok) restocked++;
					else failed++;
				}
				continue;
			}

			const createdRes = await createProduct({
				sku: row.sku,
				name: row.name.trim(),
				unit: row.unit || 'pcs',
				unitPriceMinor: row.sellPriceMinor,
				taxRateBps: row.taxRateBps,
				reorderLevel: row.reorderLevel
			});
			if (!createdRes.ok) {
				failed++;
				continue;
			}
			createdSkuIds.set(row.sku, createdRes.data.id);
			created++;
			if (row.qty > 0) {
				const adj = await adjustStock({
					productId: createdRes.data.id,
					quantityDelta: row.qty,
					reason
				});
				if (adj.ok) restocked++;
				else failed++;
			}
		}

		importing = false;
		rows = [];
		analysis = null;
		rawMatrix = [];
		await loadExistingProducts();
		importResult = `Committed: ${created} new SKU(s), ${restocked} stock receipt(s)${failed > 0 ? `, ${failed} skipped/needs review` : ''}.`;
	}

	function handleShortcut(event: KeyboardEvent) {
		if (event.key !== 'F9' || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
		if (document.querySelector('[role="dialog"]')) return;
		const target = event.target as HTMLElement | null;
		if (target?.id === 'quick-agent-input' || target?.hasAttribute('data-global-search')) return;
		event.preventDefault();
		void commitImport();
	}
</script>

<svelte:head>
	<title>{tr('import.title')} · Desktop Billing</title>
</svelte:head>
<svelte:window onkeydown={handleShortcut} />

<AppShell title={tr('import.title')} subtitle={tr('import.subtitle')} currentPath="/inventory/import">
	<div class="flex flex-col gap-gutter-md">
		<!-- Stitch Header with Back to Inventory -->
		<div class="flex flex-wrap items-center justify-between gap-gutter-md">
			<div class="flex items-center gap-gutter-sm">
				<a
					href="/"
					aria-label="Back to Inventory"
					class="inline-flex size-8 items-center justify-center rounded-sm border border-outline-variant bg-surface text-on-surface hover:bg-surface-container-low"
				>
					<ArrowLeft class="size-4" aria-hidden="true" />
				</a>
				<div>
					<h1 class="font-heading text-headline-lg font-bold text-on-surface">
						{tr('import.title')}
					</h1>
					<p class="text-body-sm text-on-surface-variant">
						{tr('import.subtitle')}
					</p>
				</div>
			</div>
			{#if analysis}
				<Button
					type="button"
					variant="outline"
					size="sm"
					class="rounded-sm bg-surface"
					onclick={() => (showSchemaMapper = !showSchemaMapper)}
				>
					<SlidersHorizontal class="size-4" />
					{showSchemaMapper ? tr('import.hideMapper') : tr('import.mapColumns')}
				</Button>
			{/if}
		</div>

		{#if fileError}
			<div class="rounded-card border border-error bg-error-container p-gutter-md text-body-sm text-on-error-container" role="alert">
				{fileError}
			</div>
		{/if}
		{#if importResult}
			<div class="flex items-center gap-gutter-sm rounded-card border border-success bg-success-container p-gutter-md text-body-sm text-on-success-container" role="status">
				<CheckCircle2 class="size-4 shrink-0" />
				<span>{importResult}</span>
			</div>
		{/if}

		<!-- Stitch Top Zone: 7-col Dropzone + 5-col Supplier Bill Details -->
		<section class="grid grid-cols-1 items-stretch gap-gutter-md lg:grid-cols-12">
			<!-- Dropzone (7 cols) -->
			<div class="flex flex-col justify-between gap-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg lg:col-span-7">
				<label
					for="bill-file-input"
					class="flex cursor-pointer flex-col items-center justify-center gap-gutter-xs rounded-card border-2 border-dashed border-outline-variant bg-surface-container-low p-gutter-lg text-center transition-colors hover:border-primary"
				>
					<FileUp class="size-7 text-primary" aria-hidden="true" />
					<span class="font-heading text-title-md font-semibold text-on-surface">
						{tr('import.dropTitle')}
					</span>
					<span class="text-body-sm text-on-surface-variant">
						{tr('import.dropHint')} (<span class="tabular-mono">asset/inventory-sample.xlsx</span>)
					</span>
					<input
						id="bill-file-input"
						type="file"
						accept=".xlsx,.csv,.xls,.pdf,.png,.jpg,.jpeg"
						class="sr-only"
						onchange={handleFileSelect}
					/>
				</label>

				{#if fileName}
					<div class="flex items-center justify-between gap-gutter-sm rounded-sm border border-primary/20 bg-primary-tint/50 px-gutter-md py-gutter-sm">
						<div class="flex min-w-0 items-center gap-gutter-sm">
							<FileSpreadsheet class="size-5 shrink-0 text-primary" aria-hidden="true" />
							<div class="min-w-0">
								<div class="truncate text-body-sm font-semibold text-on-surface">{fileName}</div>
								<div class="tabular-mono text-mono-sm text-on-surface-variant">
									{fileSizeLabel} · {activeRows.length} line items extracted
									{#if analysis && analysis.skippedBlankRows > 0}
										· {analysis.skippedBlankRows} blank rows cleaned
									{/if}
								</div>
							</div>
						</div>
						<Badge class="bg-success-container text-on-success-container">
							{parsing ? 'Parsing…' : 'Parsed'}
						</Badge>
					</div>
				{/if}
			</div>

			<!-- Supplier & Bill Metadata (5 cols) -->
			<div class="flex flex-col justify-between gap-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg lg:col-span-5">
				<h2 class="font-heading text-headline-md font-semibold text-on-surface">{tr('import.supplierDetails')}</h2>
				<div class="grid grid-cols-1 gap-gutter-sm sm:grid-cols-2">
					<div class="space-y-1 sm:col-span-2">
						<Label for="import-supplier" class="text-label-sm font-semibold text-on-surface-variant uppercase">
							{tr('import.creditorSupplier')}
						</Label>
						<Input
							id="import-supplier"
							placeholder={tr('import.creditorSupplier')}
							class="rounded-sm"
							bind:value={supplierName}
						/>
					</div>
					<div class="space-y-1">
						<Label for="import-bill-ref" class="text-label-sm font-semibold text-on-surface-variant uppercase">
							{tr('import.billRef')}
						</Label>
						<Input
							id="import-bill-ref"
							placeholder="BILL-4418"
							class="tabular-mono rounded-sm"
							bind:value={billRef}
						/>
					</div>
					<div class="space-y-1">
						<Label for="import-bill-date" class="text-label-sm font-semibold text-on-surface-variant uppercase">
							{tr('import.billDate')}
						</Label>
						<Input id="import-bill-date" class="tabular-mono rounded-sm" bind:value={billDate} />
					</div>
				</div>
			</div>
		</section>

		<!-- Total-Row Self-Verification Banner (utilizing Total rows for calculation check!) -->
		{#if analysis && analysis.totalCheck.status !== 'not-found'}
			{@const tc = analysis.totalCheck}
			<section
				role="status"
				class="flex flex-wrap items-center justify-between gap-gutter-md rounded-card border p-gutter-md text-body-sm {tc.status ===
				'verified'
					? 'border-success bg-success-container text-on-success-container'
					: 'border-warning bg-warning-container text-on-warning-container'}"
			>
				<div class="flex items-center gap-gutter-sm">
					{#if tc.status === 'verified'}
						<CheckCircle2 class="size-5 shrink-0" aria-hidden="true" />
					{:else}
						<TriangleAlert class="size-5 shrink-0" aria-hidden="true" />
					{/if}
					<div>
						<p class="font-semibold">
							{tc.status === 'verified'
								? `Sheet "${tc.label}" Row Verified (Row ${tc.rowNumber})`
								: `Sheet "${tc.label}" Row Mismatch Detected (Row ${tc.rowNumber})`}
						</p>
						<p class="tabular-mono text-mono-sm">
							Computed sum: ₹{formatMinorUnits(tc.computedAmountMinor)} ({tc.computedQty} qty)
							{#if tc.sheetAmountMinor !== null}
								· Sheet total: ₹{formatMinorUnits(tc.sheetAmountMinor)}
							{/if}
							{#if tc.sheetQty !== null}
								({tc.sheetQty} qty)
							{/if}
							{#if tc.amountDeltaMinor !== null && tc.amountDeltaMinor !== 0}
								· Difference: ₹{formatMinorUnits(Math.abs(tc.amountDeltaMinor))}
							{/if}
						</p>
					</div>
				</div>
				<Badge class="bg-surface text-on-surface">Self-Check Eval</Badge>
			</section>
		{/if}

		<!-- Interactive Excel Schema Mapper (User's Format -> DB Schema) -->
		{#if analysis && showSchemaMapper}
			<section class="space-y-gutter-sm rounded-card border border-outline-variant bg-surface p-gutter-lg">
				<div>
					<h2 class="font-heading text-headline-md font-semibold text-on-surface">
						{tr('import.schemaTitle')}
					</h2>
					<p class="text-body-sm text-on-surface-variant">
						{tr('import.schemaSubtitle')}
					</p>
				</div>
				<div class="grid gap-gutter-sm sm:grid-cols-2 lg:grid-cols-4">
					{#each analysis.columns as col (col.index)}
						<label class="flex flex-col gap-1 rounded-sm border border-outline-variant bg-surface-container-low p-gutter-sm">
							<span class="truncate text-label-sm font-semibold text-on-surface">
								{col.header || `Column ${col.index + 1}`}
							</span>
							<span class="tabular-mono truncate text-mono-sm text-on-surface-variant">
								e.g. {col.sampleValue || '—'}
							</span>
							<select
								value={col.mappedTo}
								onchange={(e) =>
									updateColumnMapping(col.index, e.currentTarget.value as CanonicalColumn)}
								class="mt-1 h-8 rounded-sm border border-outline-variant bg-surface px-2 text-body-sm text-on-surface"
							>
								{#each COLUMN_OPTIONS as opt (opt.value)}
									<option value={opt.value}>{opt.label}</option>
								{/each}
							</select>
						</label>
					{/each}
				</div>
			</section>
		{/if}

		<!-- Stitch Extracted Products Review Table -->
		<section class="overflow-hidden rounded-card border border-outline-variant bg-surface">
			<div class="flex flex-wrap items-center justify-between gap-gutter-md border-b border-outline-variant px-gutter-lg py-gutter-md">
				<div>
					<h2 class="font-heading text-headline-md font-semibold text-on-surface">
						{tr('import.reviewTitle')}
					</h2>
					<p class="text-body-sm text-on-surface-variant">
						{tr('import.reviewSubtitle')}
					</p>
				</div>
				<div class="tabular-mono flex flex-wrap items-center gap-gutter-sm text-mono-sm text-on-surface-variant">
					<span>{matchedCount} Matched</span>
					<span>·</span>
					<span class="font-semibold text-primary">{newCount} New SKUs</span>
					{#if reviewCount > 0}
						<span>·</span>
						<span class="font-semibold text-warning">{reviewCount} Needs Review</span>
					{/if}
				</div>
			</div>

			<div class="overflow-x-auto">
				<table class="w-full border-collapse text-left">
					<thead class="border-b border-outline-variant bg-surface-container-low">
						<tr>
							<th scope="col" class="w-10 px-gutter-sm py-2"><span class="sr-only">Inspect</span></th>
							<th scope="col" class="px-gutter-md py-2 text-label-sm font-semibold text-on-surface-variant uppercase">{tr('import.productNameSku')}</th>
							<th scope="col" class="px-gutter-md py-2 text-label-sm font-semibold text-on-surface-variant uppercase">{tr('import.category')}</th>
							<th scope="col" class="w-24 px-gutter-md py-2 text-right text-label-sm font-semibold text-on-surface-variant uppercase">{tr('common.qty')}</th>
							<th scope="col" class="w-28 px-gutter-md py-2 text-right text-label-sm font-semibold text-on-surface-variant uppercase">{tr('import.unitCost')}</th>
							<th scope="col" class="w-28 px-gutter-md py-2 text-right text-label-sm font-semibold text-on-surface-variant uppercase">{tr('import.sellPrice')}</th>
							<th scope="col" class="px-gutter-md py-2 text-label-sm font-semibold text-on-surface-variant uppercase">{tr('import.dbMatch')}</th>
							<th scope="col" class="w-12 px-gutter-sm py-2"><span class="sr-only">Skip</span></th>
						</tr>
					</thead>
					<tbody class="divide-y divide-outline-variant">
						{#if pagedRows.length === 0}
							<tr>
								<td colspan={8} class="px-gutter-lg py-gutter-xl text-center text-body-sm text-on-surface-variant">
									{tr('import.emptyTable')}
								</td>
							</tr>
						{:else}
							{#each pagedRows as row (row.id)}
								{@const isOpen = expandedRowId === row.id}
								<tr
									class="transition-colors {row.dbMatch === 'review'
										? 'bg-warning-container/25 hover:bg-warning-container/35'
										: row.dbMatch === 'new'
											? 'bg-primary-tint/20 hover:bg-primary-tint/30'
											: 'hover:bg-surface-container-low'}"
								>
									<td class="px-gutter-sm py-2.5 text-center">
										<button
											type="button"
											aria-expanded={isOpen}
											aria-label={`Inspect raw row ${row.rowNumber}`}
											onclick={() => (expandedRowId = isOpen ? null : row.id)}
											class="inline-flex size-7 cursor-pointer items-center justify-center rounded-sm text-on-surface-variant hover:bg-surface-container hover:text-on-surface"
										>
											<ChevronRight
												class="size-4 transition-transform duration-150 {isOpen ? 'rotate-90' : ''}"
												aria-hidden="true"
											/>
										</button>
									</td>
									<td class="px-gutter-md py-2.5">
										<input
											type="text"
											value={row.name}
											aria-label={`Product name for ${row.sku}`}
											onchange={(e) => updateRowField(row.id, 'name', e.currentTarget.value)}
											class="w-full rounded-sm border border-outline-variant bg-surface px-2 py-1 text-body-sm font-semibold text-on-surface"
										/>
										<div class="mt-0.5 flex flex-wrap items-center gap-2">
											<span class="tabular-mono text-mono-sm {row.dbMatch === 'new' ? 'text-primary' : 'text-on-surface-variant'}">
												{row.dbMatch === 'new' ? 'NEW ' : ''}SKU: {row.sku}
											</span>
											{#if row.warning}
												<span role="alert" class="text-body-sm text-warning">{row.warning}</span>
											{/if}
										</div>
									</td>
									<td class="px-gutter-md py-2.5 text-body-sm text-on-surface-variant">{row.category}</td>
									<td class="px-gutter-md py-2.5 text-right">
										<input
											type="number"
											min={0}
											value={row.qty}
											aria-label={`Quantity for ${row.sku}`}
											onchange={(e) => updateRowField(row.id, 'qty', e.currentTarget.value)}
											class="tabular-mono w-20 rounded-sm border border-outline-variant bg-surface px-2 py-1 text-right text-mono-sm"
										/>
									</td>
									<td class="px-gutter-md py-2.5 text-right">
										<input
											type="text"
											value={formatMinorUnits(row.unitCostMinor)}
											aria-label={`Unit cost for ${row.sku}`}
											onchange={(e) => updateRowField(row.id, 'unitCost', e.currentTarget.value)}
											class="tabular-mono w-24 rounded-sm border border-outline-variant bg-surface px-2 py-1 text-right text-mono-sm"
										/>
									</td>
									<td class="px-gutter-md py-2.5 text-right">
										<input
											type="text"
											value={formatMinorUnits(row.sellPriceMinor)}
											aria-label={`Sell price for ${row.sku}`}
											aria-invalid={row.sellPriceMinor <= 0}
											onchange={(e) => updateRowField(row.id, 'sellPrice', e.currentTarget.value)}
											class="tabular-mono w-24 rounded-sm border bg-surface px-2 py-1 text-right text-mono-sm {row.sellPriceMinor <=
											0
												? 'border-warning'
												: 'border-outline-variant'}"
										/>
									</td>
									<td class="px-gutter-md py-2.5">
										{#if row.dbMatch === 'matched'}
											<Badge class="bg-success-container text-on-success-container">{tr('import.matchedSku')}</Badge>
										{:else if row.dbMatch === 'new'}
											<Badge class="bg-primary-tint text-on-primary-tint">{tr('import.newSku')}</Badge>
										{:else}
											<Badge class="bg-warning-container text-on-warning-container">{tr('import.needsReview')}</Badge>
										{/if}
									</td>
									<td class="px-gutter-sm py-2.5 text-center">
										<button
											type="button"
											aria-label={`Skip ${row.sku}`}
											onclick={() => skipRow(row.id)}
											class="inline-flex size-7 cursor-pointer items-center justify-center rounded-sm text-on-surface-variant hover:bg-error-container hover:text-error"
										>
											<X class="size-4" aria-hidden="true" />
										</button>
									</td>
								</tr>
								{#if isOpen}
									<tr class="bg-surface-container-low">
										<td colspan={8} class="px-gutter-xl py-2.5 text-body-sm text-on-surface-variant">
											Raw row #{row.rowNumber}:
											<span class="tabular-mono text-mono-sm text-on-surface">"{row.rawLine}"</span>
											{#if row.existingStock !== null}
												· Current stock: <span class="tabular-mono font-semibold">{row.existingStock}</span> →
												New stock: <span class="tabular-mono font-semibold text-success">{row.existingStock + row.qty}</span>
											{:else}
												· New catalog item (unit: {row.unit}, reorder: {row.reorderLevel})
											{/if}
										</td>
									</tr>
								{/if}
							{/each}
						{/if}
					</tbody>
				</table>
			</div>

			{#if activeRows.length > PAGE_SIZE}
				<div class="flex flex-wrap items-center justify-between gap-gutter-sm border-t border-outline-variant bg-surface-container-low px-gutter-lg py-gutter-sm">
					<span class="tabular-mono text-mono-sm text-on-surface-variant">
						Page {pageIndex + 1} of {totalPages} · {activeRows.length} items ready
					</span>
					<div class="flex items-center gap-1">
						<Button
							type="button"
							size="sm"
							variant="outline"
							class="h-7 rounded-sm text-label-sm"
							disabled={pageIndex === 0}
							onclick={() => (pageIndex = Math.max(0, pageIndex - 1))}
						>
							Prev
						</Button>
						<Button
							type="button"
							size="sm"
							variant="outline"
							class="h-7 rounded-sm text-label-sm"
							disabled={pageIndex >= totalPages - 1}
							onclick={() => (pageIndex = Math.min(totalPages - 1, pageIndex + 1))}
						>
							Next
						</Button>
					</div>
				</div>
			{/if}
		</section>
	</div>

	<!-- Stitch Sticky Bottom Commit Footer -->
	{#snippet footer()}
		<div class="flex flex-wrap items-center justify-between gap-gutter-md">
			<div class="flex items-center gap-gutter-md text-body-sm">
				<span><strong class="tabular-mono text-mono-md">{activeRows.length}</strong> items extracted</span>
				<span class="text-on-surface-variant">·</span>
				<span>Bill Total: <strong class="tabular-mono text-mono-md text-on-surface">₹{formatMinorUnits(billTotalMinor)}</strong></span>
			</div>
			<div class="flex items-center gap-gutter-sm">
				<Button href="/" variant="outline" size="sm" class="min-h-9 rounded-sm">{tr('common.cancel')}</Button>
				<Button
					type="button"
					size="sm"
					class="min-h-9 rounded-sm px-gutter-lg"
					disabled={importing || activeRows.length === 0}
					onclick={commitImport}
				>
					<span>{importing ? tr('import.committing') : tr('import.commitBtn')}</span>
					<kbd class="tabular-mono ml-1 rounded-sm bg-primary-container px-1.5 py-0.5 text-mono-sm text-on-primary-container">F9</kbd>
				</Button>
			</div>
		</div>
	{/snippet}
</AppShell>
