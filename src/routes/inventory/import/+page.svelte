<script lang="ts">
	import CheckCircle2 from '@lucide/svelte/icons/check-circle-2';
	import FileSpreadsheet from '@lucide/svelte/icons/file-spreadsheet';
	import FileUp from '@lucide/svelte/icons/file-up';
	import AppShell from '$lib/components/app-shell.svelte';
	import { appConfig } from '$lib/config';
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
	import {
		adjustStock,
		createProduct,
		formatMinorUnits,
		parseProductDraft
	} from '$lib/features/inventory';

	interface ImportPreviewRow {
		rowNumber: number;
		sku: string;
		name: string;
		unit: string;
		unitPrice: string;
		taxRate: string;
		reorderLevel: string;
		openingStock: number;
		error: string | null;
	}

	let rows = $state<ImportPreviewRow[]>([]);
	let fileName = $state('');
	let fileError = $state('');
	let importing = $state(false);
	let importResult = $state('');

	function sanitizeFormulaPrefix(cell: string): string {
		const trimmed = cell.trim();
		if (/^[=+\-@]/.test(trimmed)) return trimmed.slice(1).trim();
		return trimmed;
	}

	async function handleFileSelect(event: Event) {
		fileError = '';
		importResult = '';
		rows = [];
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;

		if (file.size > appConfig.storage.maxImportFileBytes) {
			fileError = 'File exceeds the 10 MB security size limit.';
			return;
		}
		fileName = file.name;
		const lower = file.name.toLowerCase();

		if (!lower.endsWith('.csv')) {
			fileError =
				'CSV instant preview is ready now. Excel (.xlsx), PDF, and bill-photo OCR parsers are tracked in Issue #5.';
			return;
		}

		const text = await file.text();
		const lines = text
			.split(/\r?\n/)
			.map((l) => l.trim())
			.filter(Boolean);

		if (lines.length < 2) {
			fileError = 'CSV must include a header row and at least one product row.';
			return;
		}

		// Expected columns: sku,name,unit,unit_price,tax_rate,reorder_level,opening_stock
		const parsedRows: ImportPreviewRow[] = [];
		for (let i = 1; i < Math.min(lines.length, 501); i++) {
			const cols = lines[i].split(',').map(sanitizeFormulaPrefix);
			const [sku = '', name = '', unit = 'pcs', unitPrice = '0', taxRate = '18', reorderLevel = '0', stockStr = '0'] = cols;
			const parsed = parseProductDraft({ sku, name, unit, unitPrice, taxRate, reorderLevel });
			const openingStock = /^\d+$/.test(stockStr) ? Number(stockStr) : 0;
			parsedRows.push({
				rowNumber: i,
				sku: sku.toUpperCase(),
				name,
				unit,
				unitPrice,
				taxRate,
				reorderLevel,
				openingStock,
				error: parsed.ok ? null : Object.values(parsed.errors).join('; ')
			});
		}
		rows = parsedRows;
	}

	async function commitImport() {
		if (importing) return;
		const validRows = rows.filter((r) => !r.error);
		if (validRows.length === 0) return;

		importing = true;
		fileError = '';
		importResult = '';
		let created = 0;
		let failed = 0;

		for (const row of validRows) {
			const parsed = parseProductDraft({
				sku: row.sku,
				name: row.name,
				unit: row.unit,
				unitPrice: row.unitPrice,
				taxRate: row.taxRate,
				reorderLevel: row.reorderLevel
			});
			if (!parsed.ok) {
				failed += 1;
				continue;
			}
			const res = await createProduct(parsed.value);
			if (!res.ok) {
				failed += 1;
				row.error = res.error.message;
				continue;
			}
			if (row.openingStock > 0) {
				await adjustStock({
					productId: res.data.id,
					quantityDelta: row.openingStock,
					reason: 'Inventory import'
				});
			}
			created += 1;
		}

		importing = false;
		importResult = `Imported ${created} product(s)${failed > 0 ? `, ${failed} skipped` : ''}.`;
	}
</script>

<svelte:head>
	<title>Import Inventory · Desktop Billing</title>
</svelte:head>

<AppShell title="Import Inventory" subtitle="Upload CSV, Excel, PDF, or supplier bill" currentPath="/inventory/import">
	<div class="space-y-gutter-lg">
		<div class="flex flex-col gap-gutter-md sm:flex-row sm:items-end sm:justify-between">
			<div>
				<h1 class="font-heading text-headline-lg font-bold text-on-surface">
					Import Inventory (Bill / Excel / PDF / CSV)
				</h1>
				<p class="mt-gutter-xs text-body-sm text-on-surface-variant">
					Upload a supplier catalog or stock sheet to preview and add products in bulk.
				</p>
			</div>
			<Button href="/" variant="outline" class="rounded-sm">Back to Inventory</Button>
		</div>

		<section class="rounded-card border border-dashed border-outline bg-surface p-gutter-xl text-center">
			<FileSpreadsheet class="mx-auto size-10 text-primary" />
			<h2 class="mt-gutter-md font-heading text-headline-md font-semibold text-on-surface">
				Choose a CSV, Excel (.xlsx), PDF, or Bill file
			</h2>
			<p class="mt-gutter-xs text-body-sm text-on-surface-variant">
				CSV columns: <span class="tabular-mono">sku,name,unit,unit_price,tax_rate,reorder_level,opening_stock</span> (max 10 MB)
			</p>
			<div class="mt-gutter-md">
				<label
					for="inventory-file-upload"
					class="inline-flex min-h-10 cursor-pointer items-center gap-gutter-sm rounded-sm bg-primary px-gutter-md py-gutter-sm text-label-lg font-semibold text-on-primary hover:bg-primary-container"
				>
					<FileUp class="size-4" />
					Select File
				</label>
				<input
					id="inventory-file-upload"
					name="inventoryFile"
					type="file"
					accept=".csv,.xlsx,.pdf,image/*"
					class="sr-only"
					onchange={handleFileSelect}
				/>
			</div>
			{#if fileName}
				<p class="mt-gutter-sm text-label-sm text-on-surface-variant">Selected: {fileName}</p>
			{/if}
		</section>

		{#if fileError}
			<div class="rounded-card border border-warning bg-warning-container p-gutter-md text-body-sm text-on-warning-container" role="alert">
				{fileError}
			</div>
		{/if}
		{#if importResult}
			<div class="flex items-center gap-gutter-sm rounded-card border border-success bg-success-container p-gutter-md text-body-sm text-on-success-container" role="status">
				<CheckCircle2 class="size-4 shrink-0" />
				{importResult}
			</div>
		{/if}

		{#if rows.length > 0}
			<section class="rounded-card border border-outline-variant bg-surface p-gutter-lg space-y-gutter-md">
				<div class="flex flex-wrap items-center justify-between gap-gutter-sm">
					<h2 class="font-heading text-headline-md font-semibold">
						Import Preview ({rows.length} rows)
					</h2>
					<Button class="rounded-sm" disabled={importing} onclick={commitImport}>
						{importing ? 'Importing…' : 'Confirm & Import Valid Rows'}
					</Button>
				</div>
				<Table>
					<TableHeader class="bg-surface-container-low">
						<TableRow>
							<TableHead>SKU</TableHead>
							<TableHead>Product</TableHead>
							<TableHead class="text-right">Price</TableHead>
							<TableHead class="text-right">GST %</TableHead>
							<TableHead class="text-right">Opening Stock</TableHead>
							<TableHead>Status</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{#each rows as row (row.rowNumber)}
							<TableRow>
								<TableCell class="tabular-mono font-semibold">{row.sku}</TableCell>
								<TableCell>{row.name}</TableCell>
								<TableCell class="tabular-mono text-right">{row.unitPrice}</TableCell>
								<TableCell class="tabular-mono text-right">{row.taxRate}%</TableCell>
								<TableCell class="tabular-mono text-right">{row.openingStock}</TableCell>
								<TableCell>
									{#if row.error}
										<Badge class="bg-error-container text-on-error-container">{row.error}</Badge>
									{:else}
										<Badge class="bg-success-container text-on-success-container">Ready</Badge>
									{/if}
								</TableCell>
							</TableRow>
						{/each}
					</TableBody>
				</Table>
			</section>
		{/if}
	</div>
</AppShell>
