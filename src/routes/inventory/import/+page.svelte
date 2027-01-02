<script lang="ts">
	import { getContext, onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import CheckCircle2 from '@lucide/svelte/icons/check-circle-2';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import FileSpreadsheet from '@lucide/svelte/icons/file-spreadsheet';
	import FileText from '@lucide/svelte/icons/file-text';
	import FileUp from '@lucide/svelte/icons/file-up';
	import ImageIcon from '@lucide/svelte/icons/image';
	import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import X from '@lucide/svelte/icons/x';
	import { SHELL_FOOTER_KEY, type ShellFooterContext } from '$lib/components/app-shell.svelte';
	import { reportTransportFailure } from '$lib/state/health.svelte';
	import { appConfig } from '$lib/config';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import {
		Dialog,
		DialogContent,
		DialogDescription,
		DialogFooter,
		DialogHeader,
		DialogTitle
	} from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import type { Product } from '$lib/domain';
	import { tr } from '$lib/i18n/state.svelte';
	import { clearPageState, loadPageState, savePageStateDebounced } from '$lib/state/persist';
	import { tryAsync } from '$lib/errors';
	import { transport } from '$lib/adapters';
	import {
		PRODUCT_UNIT_GROUPS,
		adjustStock,
		createProduct,
		formatMinorUnits,
		listProducts
	} from '$lib/features/inventory';
	import {
		clearImportBatch,
		countUncommittedRowsForFile,
		detectValidatedImportKind,
		formatFileSize,
		hasUncommittedImportRows,
		pruneCommittedRows,
		removeFileFromBatch,
		type UploadedImportFile
	} from '$lib/features/inventory/import-batch';
	import {
		analyzeImportMatrix,
		cleanupImportRows,
		computePurchaseLineAmounts,
		parseMoneyToMinor,
		parseSpreadsheetWorkbook,
		parseTaxRateToBps,
		type CanonicalColumn,
		type ExtractedImportRow,
		type ImportAnalysis,
		type PurchaseGstMode
	} from '$lib/features/inventory/import-engine';
	import { extractImageText } from '$lib/features/inventory/ocr-client';
	import { parsePdfDocument } from '$lib/features/inventory/pdf-parser';
	import { parseTextToImportMatrix, type BillMetadata } from '$lib/features/inventory/text-parser';

	const COLUMN_OPTIONS: { value: CanonicalColumn; label: string }[] = [
		{ value: 'sku', label: 'SKU / Code' },
		{ value: 'name', label: 'Product Name' },
		{ value: 'category', label: 'Category' },
		{ value: 'unit', label: 'Unit' },
		{ value: 'qty', label: 'Qty / Stock' },
		{ value: 'unitCost', label: 'Unit Cost' },
		{ value: 'sellPrice', label: 'Sell Price' },
		{ value: 'discountRate', label: 'Discount %' },
		{ value: 'taxRate', label: 'GST %' },
		{ value: 'cgstRate', label: 'CGST %' },
		{ value: 'sgstRate', label: 'SGST %' },
		{ value: 'igstRate', label: 'IGST %' },
		{ value: 'taxableAmount', label: 'Taxable Value' },
		{ value: 'gstAmount', label: 'GST Amount' },
		{ value: 'reorderLevel', label: 'Reorder Level' },
		{ value: 'lineTotal', label: 'Line Total' },
		{ value: 'ignore', label: 'Ignore' }
	];

	const BULK_GST_RATES_BPS = [0, 500, 1200, 1800, 2800] as const;
	const PAGE_SIZE = 8;

	let existingProducts = $state<Product[]>([]);
	let uploadedFiles = $state<UploadedImportFile[]>([]);
	let activeFileId = $state<string | null>(null);
	let rawMatrices = new Map<string, string[][]>();
	let columnOverridesByFile = new Map<string, Record<number, CanonicalColumn>>();
	let rows = $state<ExtractedImportRow[]>([]);
	let purchaseGstMode = $state<PurchaseGstMode>('exclusive');
	let expandedRowId = $state<string | null>(null);
	let showSchemaMapper = $state(false);
	let showRawTextEditor = $state(false);
	let rawExtractedText = $state('');
	let previewDataUrl = $state<string | null>(null);
	let previewZoomed = $state(false);
	let isDragging = $state(false);
	let pageIndex = $state(0);
	let stateHydrated = $state(false);

	let fileError = $state('');
	let cleanupNotice = $state('');
	let parsing = $state(false);
	let importing = $state(false);
	let importResult = $state('');
	let importPartial = $state(false);
	let rowCommitErrors = $state<Record<string, string>>({});

	type PendingDiscardAction =
		| { kind: 'clear-all' }
		| { kind: 'cancel' }
		| { kind: 'remove-file'; fileId: string; fileName: string };

	let pendingDiscard = $state<PendingDiscardAction | null>(null);

	let supplierName = $state('');
	let billRef = $state('');
	let billDate = $state(
		new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).format(
			new Date()
		)
	);

	// Values auto-filled from uploaded files; user-typed values are never overwritten.
	let autoSupplier = '';
	let autoBillRef = '';

	let activeFile = $derived(
		uploadedFiles.find((f) => f.id === activeFileId) ?? uploadedFiles[uploadedFiles.length - 1] ?? null
	);
	let analysis = $derived<ImportAnalysis | null>(activeFile?.analysis ?? null);

	let activeRows = $derived(rows.filter((r) => !r.skipped));
	let matchedCount = $derived(activeRows.filter((r) => r.dbMatch === 'matched').length);
	let newCount = $derived(activeRows.filter((r) => r.dbMatch === 'new').length);
	let reviewCount = $derived(activeRows.filter((r) => r.dbMatch === 'review').length);
	let rowsWithoutGstCount = $derived(activeRows.filter((r) => r.taxRateBps === 0).length);
	let totalTaxableMinor = $derived(activeRows.reduce((sum, r) => sum + r.taxableAmountMinor, 0));
	let totalGstMinor = $derived(activeRows.reduce((sum, r) => sum + r.purchaseGstMinor, 0));
	let billTotalMinor = $derived(activeRows.reduce((sum, r) => sum + r.lineTotalMinor, 0));
	let liveTotalCheck = $derived.by(() => {
		const base = analysis?.totalCheck;
		if (!base || base.status === 'not-found' || !activeFile) return null;
		const fileRows = activeRows.filter((r) => r.sourceFile === activeFile.id);
		const computedQty = fileRows.reduce((sum, r) => sum + r.qty, 0);
		const computedAmountMinor = fileRows.reduce((sum, r) => sum + r.lineTotalMinor, 0);
		const qtyMatched = base.sheetQty !== null ? base.sheetQty === computedQty : null;
		const amountDeltaMinor =
			base.sheetAmountMinor !== null ? base.sheetAmountMinor - computedAmountMinor : null;
		const amountOk = amountDeltaMinor === null || Math.abs(amountDeltaMinor) <= 100;
		const qtyOk = qtyMatched === null || qtyMatched;
		return {
			...base,
			computedQty,
			qtyMatched,
			computedAmountMinor,
			amountDeltaMinor,
			status: qtyOk && amountOk ? ('verified' as const) : ('mismatch' as const)
		};
	});

	let totalPages = $derived(Math.max(1, Math.ceil(activeRows.length / PAGE_SIZE)));
	let pagedRows = $derived(
		activeRows.slice(pageIndex * PAGE_SIZE, (pageIndex + 1) * PAGE_SIZE)
	);
	let discardCount = $derived(
		pendingDiscard === null
			? 0
			: pendingDiscard.kind === 'remove-file'
				? countUncommittedRowsForFile(activeRows, pendingDiscard.fileId)
				: activeRows.length
	);

	interface PersistedFileSummary {
		id: string;
		name: string;
		sizeLabel: string;
		sourceKind: UploadedImportFile['sourceKind'];
		sourceBadge: string;
		status: UploadedImportFile['status'];
		error: string;
		rowCount: number;
		analysis: ImportAnalysis | null;
	}

	$effect(() => {
		if (!stateHydrated) return;
		if (uploadedFiles.length === 0 && rows.length === 0) {
			clearPageState('import');
			return;
		}
		savePageStateDebounced('import', {
			supplierName,
			billRef,
			billDate,
			showSchemaMapper,
			activeFileId,
			files: uploadedFiles.map(
				(f): PersistedFileSummary => ({
					id: f.id,
					name: f.name,
					sizeLabel: f.sizeLabel,
					sourceKind: f.sourceKind,
					sourceBadge: f.sourceBadge,
					status: f.status,
					error: f.error,
					rowCount: f.rowCount,
					analysis: f.analysis
				})
			),
			rows,
			purchaseGstMode,
			pageIndex
		});
	});

	onMount(() => {
		const saved = loadPageState<{
			supplierName: string;
			billRef: string;
			billDate: string;
			showSchemaMapper: boolean;
			activeFileId: string | null;
			files: PersistedFileSummary[];
			rows: ExtractedImportRow[];
			purchaseGstMode?: PurchaseGstMode;
			pageIndex: number;
		}>('import', {
			supplierName: '',
			billRef: '',
			billDate,
			showSchemaMapper: false,
			activeFileId: null,
			files: [],
			rows: [],
			purchaseGstMode: 'exclusive',
			pageIndex: 0
		});
		supplierName = saved.supplierName;
		billRef = saved.billRef;
		if (saved.billDate) billDate = saved.billDate;
		showSchemaMapper = saved.showSchemaMapper;
		purchaseGstMode = saved.purchaseGstMode === 'inclusive' ? 'inclusive' : 'exclusive';
		uploadedFiles = Array.isArray(saved.files)
			? saved.files.map((f) => ({
					...f,
					sheets: [],
					activeSheetIndex: 0,
					rawExtractedText: '',
					previewDataUrl: null
				}))
			: [];
		activeFileId = saved.activeFileId ?? uploadedFiles[uploadedFiles.length - 1]?.id ?? null;
		// Normalize legacy persisted rows lacking purchase GST breakdown fields.
		rows = Array.isArray(saved.rows)
			? saved.rows.map((r) => {
					const mode = r.purchaseGstMode === 'inclusive' ? 'inclusive' : purchaseGstMode;
					if (
						typeof r.taxableAmountMinor === 'number' &&
						typeof r.purchaseGstMinor === 'number' &&
						typeof r.landedUnitCostMinor === 'number' &&
						r.purchaseGstMode
					) {
						return r;
					}
					const amounts = computePurchaseLineAmounts({
						unitCostMinor: r.unitCostMinor > 0 ? r.unitCostMinor : r.sellPriceMinor,
						quantity: r.qty,
						discountBps: r.discountBps ?? 0,
						taxRateBps: r.taxRateBps ?? 0,
						gstMode: mode
					});
					return { ...r, purchaseGstMode: mode, ...amounts };
				})
			: [];
		pageIndex = saved.pageIndex;
		stateHydrated = true;
		void loadExistingProducts();
	});

	async function loadExistingProducts() {
		const res = await listProducts();
		if (!res.ok) {
			reportTransportFailure(res.error);
			fileError = res.error.message;
			return;
		}
		existingProducts = res.data;
	}

	function clearAutoMetadata() {
		if (supplierName === autoSupplier) supplierName = '';
		if (billRef === autoBillRef) billRef = '';
		autoSupplier = '';
		autoBillRef = '';
	}

	function applyMetadataDefaults(meta: BillMetadata) {
		if (meta.supplierName && (!supplierName.trim() || supplierName === autoSupplier)) {
			supplierName = meta.supplierName;
			autoSupplier = meta.supplierName;
		}
		if (meta.billRef && (!billRef.trim() || billRef === autoBillRef)) {
			billRef = meta.billRef;
			autoBillRef = meta.billRef;
		}
		if (meta.billDate) billDate = meta.billDate;
	}

	function rebuildAnalysisForFile(fileId: string) {
		const matrix = rawMatrices.get(fileId);
		if (!matrix || matrix.length === 0) return;
		const overrides = columnOverridesByFile.get(fileId);
		const next = analyzeImportMatrix(matrix, existingProducts, overrides, purchaseGstMode);
		const taggedRows = next.rows.map((r) => ({
			...r,
			id: `${fileId}-${r.id}`,
			sourceFile: fileId
		}));
		rows = [...rows.filter((r) => r.sourceFile !== fileId), ...taggedRows];
		uploadedFiles = uploadedFiles.map((f) =>
			f.id === fileId
				? { ...f, analysis: next, rowCount: taggedRows.length, status: 'parsed', error: '' }
				: f
		);
		pageIndex = 0;
		applyMetadataDefaults(next.metadata);
	}

	function selectActiveFile(fileId: string) {
		activeFileId = fileId;
		const found = uploadedFiles.find((f) => f.id === fileId);
		if (!found) return;
		rawExtractedText = found.rawExtractedText;
		previewDataUrl = found.previewDataUrl;
		previewZoomed = false;
	}

	function selectSheet(fileId: string, index: number) {
		const fileEntry = uploadedFiles.find((f) => f.id === fileId);
		if (!fileEntry || index < 0 || index >= fileEntry.sheets.length) return;
		uploadedFiles = uploadedFiles.map((f) =>
			f.id === fileId ? { ...f, activeSheetIndex: index } : f
		);
		columnOverridesByFile.delete(fileId);
		rawMatrices.set(fileId, fileEntry.sheets[index].matrix);
		rebuildAnalysisForFile(fileId);
	}

	function reparseExtractedText() {
		if (!activeFile) return;
		fileError = '';
		const parsed = parseTextToImportMatrix(rawExtractedText);
		if (parsed.matrix.length < 2) {
			fileError =
				'Could not detect product line items from the edited text. Include at least a product name, quantity, and rate.';
			return;
		}
		columnOverridesByFile.delete(activeFile.id);
		rawMatrices.set(activeFile.id, parsed.matrix);
		uploadedFiles = uploadedFiles.map((f) =>
			f.id === activeFile.id ? { ...f, rawExtractedText } : f
		);
		applyMetadataDefaults(parsed.metadata);
		rebuildAnalysisForFile(activeFile.id);
	}

	function readFileAsDataUrl(file: File): Promise<string> {
		return new Promise((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => resolve(String(reader.result ?? ''));
			reader.onerror = () => reject(new Error('Failed to preview image.'));
			reader.readAsDataURL(file);
		});
	}

	function updateColumnMapping(colIdx: number, mapped: CanonicalColumn) {
		if (!activeFile || !rawMatrices.has(activeFile.id)) return;
		const prev = columnOverridesByFile.get(activeFile.id) ?? {};
		columnOverridesByFile.set(activeFile.id, { ...prev, [colIdx]: mapped });
		rebuildAnalysisForFile(activeFile.id);
	}

	function clearRowCommitError(id: string) {
		if (!(id in rowCommitErrors)) return;
		const next = { ...rowCommitErrors };
		delete next[id];
		rowCommitErrors = next;
	}

	function removeUploadedFile(fileId: string) {
		const removedRowIds = new Set(rows.filter((r) => r.sourceFile === fileId).map((r) => r.id));
		const next = removeFileFromBatch(uploadedFiles, rows, fileId);
		uploadedFiles = next.files;
		rows = next.rows;
		rawMatrices.delete(fileId);
		columnOverridesByFile.delete(fileId);
		if (expandedRowId && removedRowIds.has(expandedRowId)) expandedRowId = null;
		if (removedRowIds.size > 0) {
			rowCommitErrors = Object.fromEntries(
				Object.entries(rowCommitErrors).filter(([id]) => !removedRowIds.has(id))
			);
		}
		fileError = '';
		cleanupNotice = '';

		if (uploadedFiles.length === 0) {
			activeFileId = null;
			rawExtractedText = '';
			previewDataUrl = null;
			previewZoomed = false;
			showSchemaMapper = false;
			showRawTextEditor = false;
			expandedRowId = null;
			rowCommitErrors = {};
			importResult = '';
			importPartial = false;
			clearAutoMetadata();
			clearPageState('import');
		} else if (activeFileId === fileId) {
			const last = uploadedFiles[uploadedFiles.length - 1];
			selectActiveFile(last.id);
		}
		const maxPage = Math.max(0, Math.ceil(activeRows.length / PAGE_SIZE) - 1);
		if (pageIndex > maxPage) pageIndex = maxPage;
	}

	function clearAllFiles(resetMetadata = false) {
		const cleared = clearImportBatch();
		uploadedFiles = cleared.files;
		rows = cleared.rows;
		rawMatrices.clear();
		columnOverridesByFile.clear();
		activeFileId = null;
		rawExtractedText = '';
		previewDataUrl = null;
		previewZoomed = false;
		showSchemaMapper = false;
		showRawTextEditor = false;
		expandedRowId = null;
		rowCommitErrors = {};
		pendingDiscard = null;
		fileError = '';
		cleanupNotice = '';
		importResult = '';
		importPartial = false;
		pageIndex = 0;
		if (resetMetadata) {
			supplierName = '';
			billRef = '';
			autoSupplier = '';
			autoBillRef = '';
		} else {
			clearAutoMetadata();
		}
		clearPageState('import');
	}

	function requestClearAll() {
		if (!hasUncommittedImportRows(activeRows)) {
			clearAllFiles(true);
			return;
		}
		pendingDiscard = { kind: 'clear-all' };
	}

	function requestRemoveFile(fileId: string, fileName: string) {
		if (countUncommittedRowsForFile(activeRows, fileId) === 0) {
			removeUploadedFile(fileId);
			return;
		}
		pendingDiscard = { kind: 'remove-file', fileId, fileName };
	}

	function requestCancel() {
		if (!hasUncommittedImportRows(activeRows)) {
			clearAllFiles(true);
			void goto('/');
			return;
		}
		pendingDiscard = { kind: 'cancel' };
	}

	function confirmDiscard() {
		const action = pendingDiscard;
		pendingDiscard = null;
		if (!action) return;
		if (action.kind === 'remove-file') {
			removeUploadedFile(action.fileId);
			return;
		}
		clearAllFiles(true);
		if (action.kind === 'cancel') void goto('/');
	}

	function isDiscardDialogOpen() {
		return pendingDiscard !== null;
	}

	function setDiscardDialogOpen(open: boolean) {
		if (!open) pendingDiscard = null;
	}

	function runDataCleanup() {
		if (activeRows.length === 0) return;
		const res = cleanupImportRows(rows);
		rows = res.rows;
		pageIndex = 0;
		const parts: string[] = [];
		if (res.mergedDuplicates > 0) parts.push(`${res.mergedDuplicates} duplicate SKU(s) merged`);
		if (res.normalizedFields > 0) parts.push(`${res.normalizedFields} row(s) normalized`);
		if (res.removedJunk > 0) parts.push(`${res.removedJunk} empty/junk row(s) removed`);
		cleanupNotice =
			parts.length > 0
				? `Data cleanup complete: ${parts.join(', ')}.`
				: 'All rows are already clean, normalized, and unique.';
	}

	async function processSingleFile(file: File) {
		const fileId = `f-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
		const sizeLabel = formatFileSize(file.size);

		const bufRes = await tryAsync(() => file.arrayBuffer());
		if (!bufRes.ok) {
			fileError = `Could not read ${file.name}.`;
			return;
		}
		const bytes = new Uint8Array(bufRes.data);
		const validated = detectValidatedImportKind(
			bytes,
			file.name,
			file.type,
			appConfig.storage.maxImportFileBytes
		);

		if (!validated.ok) {
			fileError = `${file.name}: ${validated.error}`;
			uploadedFiles = [
				...uploadedFiles,
				{
					id: fileId,
					name: file.name,
					sizeLabel,
					sourceKind: 'spreadsheet',
					sourceBadge: '',
					status: 'error',
					error: validated.error,
					rowCount: 0,
					sheets: [],
					activeSheetIndex: 0,
					rawExtractedText: '',
					previewDataUrl: null,
					analysis: null
				}
			];
			activeFileId = fileId;
			return;
		}

		const kind = validated.kind;
		uploadedFiles = [
			...uploadedFiles,
			{
				id: fileId,
				name: file.name,
				sizeLabel,
				sourceKind: kind,
				sourceBadge: '',
				status: 'parsing',
				error: '',
				rowCount: 0,
				sheets: [],
				activeSheetIndex: 0,
				rawExtractedText: '',
				previewDataUrl: null,
				analysis: null
			}
		];
		activeFileId = fileId;

		const markFileError = (msg: string, extra?: Partial<UploadedImportFile>) => {
			fileError = `${file.name}: ${msg}`;
			uploadedFiles = uploadedFiles.map((f) =>
				f.id === fileId ? { ...f, ...extra, status: 'error', error: msg } : f
			);
		};

		if (kind === 'spreadsheet') {
			const res = await tryAsync(() => parseSpreadsheetWorkbook(bytes, file.name));
			if (!res.ok) {
				markFileError(`Could not parse spreadsheet: ${res.error.message}`);
				return;
			}
			const sheets = res.data;
			if (sheets.length === 0 || sheets[0].matrix.length < 2) {
				markFileError('Spreadsheet must include a header row and at least one product row.');
				return;
			}
			const badge = sheets.length > 1 ? `${sheets.length} sheets` : 'Spreadsheet';
			uploadedFiles = uploadedFiles.map((f) =>
				f.id === fileId ? { ...f, sheets, activeSheetIndex: 0, sourceBadge: badge } : f
			);
			rawMatrices.set(fileId, sheets[0].matrix);
			rebuildAnalysisForFile(fileId);
			return;
		}

		if (kind === 'pdf') {
			const res = await tryAsync(() =>
				parsePdfDocument(bytes, {
					ocrImage: async (pngBytes, pageLabel) => {
						const ocrRes = await extractImageText(pngBytes, pageLabel);
						if (!ocrRes.ok) throw ocrRes.error;
						return ocrRes.data.text;
					}
				})
			);
			if (!res.ok) {
				markFileError(`Could not parse PDF: ${res.error.message}`);
				return;
			}
			rawExtractedText = res.data.rawText;
			previewDataUrl = res.data.previewDataUrl;
			applyMetadataDefaults(res.data.metadata);

			if (res.data.matrix.length < 2) {
				showRawTextEditor = true;
				markFileError(
					res.data.rawText.trim().length > 0
						? 'PDF text extracted below, but no line-item table was detected automatically. Edit text and click Re-parse.'
						: 'No selectable text or OCR text found in this PDF.',
					{
						rawExtractedText: res.data.rawText,
						previewDataUrl: res.data.previewDataUrl,
						sourceBadge: res.data.engineNote
					}
				);
				return;
			}

			uploadedFiles = uploadedFiles.map((f) =>
				f.id === fileId
					? {
							...f,
							rawExtractedText: res.data.rawText,
							previewDataUrl: res.data.previewDataUrl,
							sourceBadge: res.data.engineNote
						}
					: f
			);
			rawMatrices.set(fileId, res.data.matrix);
			rebuildAnalysisForFile(fileId);
			return;
		}

		// Image OCR
		const previewRes = await tryAsync(() => readFileAsDataUrl(file));
		const imgPreview = previewRes.ok ? previewRes.data : null;
		if (imgPreview) previewDataUrl = imgPreview;

		const ocrRes = await extractImageText(bytes, file.name);
		if (!ocrRes.ok) {
			showRawTextEditor = true;
			markFileError(
				`${ocrRes.error.message} You can also paste or type the bill lines below and click Re-parse.`,
				{ previewDataUrl: imgPreview }
			);
			return;
		}

		rawExtractedText = ocrRes.data.text;
		const parsed = parseTextToImportMatrix(ocrRes.data.text);
		applyMetadataDefaults(parsed.metadata);

		if (parsed.matrix.length < 2) {
			showRawTextEditor = true;
			markFileError(
				ocrRes.data.warnings[0] ??
					'OCR text extracted below, but line items could not be structured automatically. Clean up lines and click Re-parse.',
				{
					rawExtractedText: ocrRes.data.text,
					previewDataUrl: imgPreview,
					sourceBadge: ocrRes.data.engine
				}
			);
			return;
		}

		uploadedFiles = uploadedFiles.map((f) =>
			f.id === fileId
				? {
						...f,
						rawExtractedText: ocrRes.data.text,
						previewDataUrl: imgPreview,
						sourceBadge: ocrRes.data.engine
					}
				: f
		);
		rawMatrices.set(fileId, parsed.matrix);
		rebuildAnalysisForFile(fileId);
	}

	async function processFiles(files: File[]) {
		if (files.length === 0) return;
		fileError = '';
		importResult = '';
		importPartial = false;
		cleanupNotice = '';
		parsing = true;
		for (const file of files) {
			await processSingleFile(file);
		}
		parsing = false;
	}

	async function handleFileSelect(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const files = input.files ? Array.from(input.files) : [];
		if (files.length === 0) return;
		await processFiles(files);
		input.value = '';
	}

	function handleDrop(event: DragEvent) {
		event.preventDefault();
		isDragging = false;
		const files = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : [];
		if (files.length > 0) void processFiles(files);
	}

	function handlePaste(event: ClipboardEvent) {
		const target = event.target as HTMLElement | null;
		if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
		const items = event.clipboardData?.items;
		if (!items) return;
		const pastedFiles: File[] = [];
		for (const item of items) {
			if (item.kind === 'file') {
				const file = item.getAsFile();
				if (file) pastedFiles.push(file);
			}
		}
		if (pastedFiles.length > 0) {
			event.preventDefault();
			void processFiles(pastedFiles);
		}
	}

	function recomputeRowAmounts(
		row: ExtractedImportRow,
		overrides: { qty?: number; unitCostMinor?: number; taxRateBps?: number; mode?: PurchaseGstMode }
	): ExtractedImportRow {
		const qty = overrides.qty ?? row.qty;
		const unitCostMinor = overrides.unitCostMinor ?? row.unitCostMinor;
		const taxRateBps = overrides.taxRateBps ?? row.taxRateBps;
		const mode = overrides.mode ?? row.purchaseGstMode;
		const baseCost = unitCostMinor > 0 ? unitCostMinor : row.sellPriceMinor;
		const amounts = computePurchaseLineAmounts({
			unitCostMinor: baseCost,
			quantity: qty,
			discountBps: row.discountBps,
			taxRateBps,
			gstMode: mode
		});
		return { ...row, qty, unitCostMinor, taxRateBps, purchaseGstMode: mode, ...amounts };
	}

	function setPurchaseGstMode(mode: PurchaseGstMode) {
		if (purchaseGstMode === mode) return;
		purchaseGstMode = mode;
		rows = rows.map((r) => (r.skipped ? r : recomputeRowAmounts(r, { mode })));
	}

	function applyBulkGstRate(bps: number) {
		rows = rows.map((r) =>
			r.skipped || r.taxRateBps !== 0 ? r : recomputeRowAmounts(r, { taxRateBps: bps })
		);
	}

	function updateRowField(
		id: string,
		field: 'name' | 'qty' | 'unitCost' | 'sellPrice' | 'unit' | 'taxRate',
		raw: string
	) {
		clearRowCommitError(id);
		rows = rows.map((r) => {
			if (r.id !== id) return r;
			if (field === 'unit') {
				return { ...r, unit: raw };
			}
			if (field === 'name') {
				const name = raw.trim();
				const warning = !name
					? 'Missing product name'
					: r.sellPriceMinor <= 0
						? 'Confirm selling price before commit'
						: null;
				return {
					...r,
					name: raw,
					warning,
					dbMatch: warning ? 'review' : r.matchedProductId ? 'matched' : 'new'
				};
			}
			if (field === 'qty') {
				const qty = Math.max(0, Math.min(1_000_000, Math.trunc(Number(raw) || 0)));
				return recomputeRowAmounts(r, { qty });
			}
			if (field === 'taxRate') {
				return recomputeRowAmounts(r, { taxRateBps: parseTaxRateToBps(raw) });
			}
			const minor = parseMoneyToMinor(raw);
			if (minor === null) return r;
			if (field === 'unitCost') {
				return recomputeRowAmounts(r, { unitCostMinor: minor });
			}
			const warning = !r.name.trim()
				? 'Missing product name'
				: minor <= 0
					? 'Confirm selling price before commit'
					: null;
			return {
				...r,
				sellPriceMinor: minor,
				warning,
				dbMatch: warning ? 'review' : r.matchedProductId ? 'matched' : 'new'
			};
		});
	}

	function skipRow(id: string) {
		clearRowCommitError(id);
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
		importPartial = false;
		cleanupNotice = '';

		let created = 0;
		let restocked = 0;
		let committedItems = 0;
		let failed = 0;
		const createdSkuIds = new Map<string, string>();
		const createdProductIdsByRow = new Map<string, string>();
		const committedRowIds = new Set<string>();
		const nextRowErrors: Record<string, string> = {};
		const sourceLabel =
			uploadedFiles.length > 1
				? `${uploadedFiles.length} files`
				: uploadedFiles[0]?.name || 'spreadsheet';
		const reason = billRef.trim()
			? `Bill import (${billRef.trim()}${supplierName.trim() ? ` · ${supplierName.trim()}` : ''})`
			: `File import (${sourceLabel})`;

		for (const row of activeRows) {
			if (row.dbMatch === 'review') {
				failed++;
				nextRowErrors[row.id] =
					row.warning || 'Needs review — confirm product name and selling price before commit.';
				continue;
			}
			const existingId = row.matchedProductId ?? createdSkuIds.get(row.sku) ?? null;
			if (existingId) {
				if (row.qty <= 0) {
					committedItems++;
					committedRowIds.add(row.id);
					continue;
				}
				const adj = await adjustStock(
					{
						productId: existingId,
						quantityDelta: row.qty,
						reason,
						unitCostMinor: row.unitCostMinor,
						purchaseTaxRateBps: row.taxRateBps,
						purchaseTaxMinor: row.purchaseGstMinor,
						taxInclusive: row.purchaseGstMode === 'inclusive'
					},
					transport,
					{ bulkImport: true }
				);
				if (!adj.ok) {
					failed++;
					nextRowErrors[row.id] = adj.error.message;
					if (!row.matchedProductId) createdProductIdsByRow.set(row.id, existingId);
					continue;
				}
				restocked++;
				committedItems++;
				committedRowIds.add(row.id);
				continue;
			}

			const createdRes = await createProduct(
				{
					sku: row.sku,
					name: row.name.trim(),
					unit: row.unit || 'pcs',
					unitPriceMinor: row.sellPriceMinor,
					costPriceMinor: row.unitCostMinor,
					taxRateBps: row.taxRateBps,
					reorderLevel: row.reorderLevel,
					purchaseTaxRateBps: row.taxRateBps,
					purchaseTaxMinor: row.purchaseGstMinor,
					taxInclusive: row.purchaseGstMode === 'inclusive'
				},
				transport,
				{ bulkImport: true }
			);
			if (!createdRes.ok) {
				failed++;
				nextRowErrors[row.id] = createdRes.error.message;
				continue;
			}
			createdSkuIds.set(row.sku, createdRes.data.id);
			created++;
			if (row.qty <= 0) {
				committedItems++;
				committedRowIds.add(row.id);
				continue;
			}
			const adj = await adjustStock(
				{
					productId: createdRes.data.id,
					quantityDelta: row.qty,
					reason,
					unitCostMinor: row.unitCostMinor,
					purchaseTaxRateBps: row.taxRateBps,
					purchaseTaxMinor: row.purchaseGstMinor,
					taxInclusive: row.purchaseGstMode === 'inclusive'
				},
				transport,
				{ bulkImport: true }
			);
			if (!adj.ok) {
				failed++;
				// Link row to the newly created product so retrying updates stock instead of duplicating the SKU.
				createdProductIdsByRow.set(row.id, createdRes.data.id);
				nextRowErrors[row.id] = `Product created, stock update failed: ${adj.error.message}`;
				continue;
			}
			restocked++;
			committedItems++;
			committedRowIds.add(row.id);
		}

		if (committedRowIds.size > 0) {
			for (const r of rows) {
				if (r.skipped) committedRowIds.add(r.id);
			}
		}

		const updatedRows =
			createdProductIdsByRow.size > 0
				? rows.map((r) => {
						const productId = createdProductIdsByRow.get(r.id);
						return productId ? { ...r, matchedProductId: productId, dbMatch: 'matched' as const } : r;
					})
				: rows;
		const remaining = pruneCommittedRows(uploadedFiles, updatedRows, committedRowIds);

		importing = false;
		if (remaining.rows.length === 0) {
			clearAllFiles(false);
			await loadExistingProducts();
			importPartial = false;
			importResult = `Added ${created} new SKU(s), updated ${restocked} stock(s). Upload buffer cleared.`;
			return;
		}

		const keptFileIds = new Set(remaining.files.map((f) => f.id));
		for (const fileId of [...rawMatrices.keys()]) {
			if (!keptFileIds.has(fileId)) rawMatrices.delete(fileId);
		}
		for (const fileId of [...columnOverridesByFile.keys()]) {
			if (!keptFileIds.has(fileId)) columnOverridesByFile.delete(fileId);
		}
		uploadedFiles = remaining.files;
		rows = remaining.rows;
		rowCommitErrors = nextRowErrors;
		const keptRowIds = new Set(remaining.rows.map((r) => r.id));
		if (expandedRowId && !keptRowIds.has(expandedRowId)) expandedRowId = null;
		if (!activeFileId || !keptFileIds.has(activeFileId)) {
			const last = uploadedFiles[uploadedFiles.length - 1];
			if (last) selectActiveFile(last.id);
			else {
				activeFileId = null;
				rawExtractedText = '';
				previewDataUrl = null;
				previewZoomed = false;
			}
		}
		const maxPage = Math.max(0, Math.ceil(activeRows.length / PAGE_SIZE) - 1);
		if (pageIndex > maxPage) pageIndex = maxPage;

		await loadExistingProducts();
		importPartial = true;
		importResult = `Committed ${committedItems} item(s); ${failed} item(s) were NOT added and remain below — fix and retry.`;
	}

	function handleShortcut(event: KeyboardEvent) {
		if (event.key !== 'F9' || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
		if (document.querySelector('[role="dialog"]')) return;
		const target = event.target as HTMLElement | null;
		if (target?.id === 'quick-agent-input' || target?.hasAttribute('data-global-search')) return;
		event.preventDefault();
		void commitImport();
	}
	const shellFooter = getContext<ShellFooterContext>(SHELL_FOOTER_KEY);
	$effect(() => {
		shellFooter?.setFooter(pageFooter);
		return () => shellFooter?.setFooter(null);
	});
</script>

<svelte:head>
	<title>{tr('import.title')} · Desktop Billing</title>
</svelte:head>
<svelte:window onkeydown={handleShortcut} onpaste={handlePaste} />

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
			<div class="flex flex-wrap items-center gap-gutter-sm">
				{#if activeRows.length > 0}
					<Button
						type="button"
						variant="outline"
						size="sm"
						class="rounded-sm bg-surface"
						onclick={runDataCleanup}
					>
						<Sparkles class="size-4" />
						Clean & Dedupe Data
					</Button>
				{/if}
				{#if rawExtractedText || (activeFile && activeFile.sourceKind !== 'spreadsheet')}
					<Button
						type="button"
						variant="outline"
						size="sm"
						class="rounded-sm bg-surface"
						onclick={() => (showRawTextEditor = !showRawTextEditor)}
					>
						<FileText class="size-4" />
						{showRawTextEditor ? 'Hide Extracted Text' : 'Edit Extracted Text'}
					</Button>
				{/if}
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
				{#if uploadedFiles.length > 0}
					<Button
						type="button"
						variant="outline"
						size="sm"
						class="rounded-sm bg-surface text-error hover:bg-error-container"
						onclick={requestClearAll}
					>
						<Trash2 class="size-4" />
						Clear All
					</Button>
				{/if}
			</div>
		</div>

		{#if fileError}
			<div class="rounded-card border border-error bg-error-container p-gutter-md text-body-sm text-on-error-container" role="alert">
				{fileError}
			</div>
		{/if}
		{#if cleanupNotice}
			<div class="flex items-center gap-gutter-sm rounded-card border border-primary/30 bg-primary-tint/50 p-gutter-md text-body-sm text-on-primary-tint" role="status">
				<Sparkles class="size-4 shrink-0" />
				<span>{cleanupNotice}</span>
			</div>
		{/if}
		{#if importResult}
			<div
				class="flex items-center gap-gutter-sm rounded-card border p-gutter-md text-body-sm {importPartial
					? 'border-warning bg-warning-container text-on-warning-container'
					: 'border-success bg-success-container text-on-success-container'}"
				role="status"
			>
				{#if importPartial}
					<TriangleAlert class="size-4 shrink-0" aria-hidden="true" />
				{:else}
					<CheckCircle2 class="size-4 shrink-0" aria-hidden="true" />
				{/if}
				<span>{importResult}</span>
			</div>
		{/if}

		<!-- Stitch Top Zone: 7-col Dropzone + 5-col Supplier Bill Details -->
		<section class="grid grid-cols-1 items-stretch gap-gutter-md lg:grid-cols-12">
			<!-- Dropzone (7 cols) -->
			<div class="flex flex-col justify-between gap-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg lg:col-span-7">
				<label
					for="bill-file-input"
					ondragover={(e) => {
						e.preventDefault();
						isDragging = true;
					}}
					ondragleave={() => (isDragging = false)}
					ondrop={handleDrop}
					class="flex cursor-pointer flex-col items-center justify-center gap-gutter-xs rounded-card border-2 border-dashed p-gutter-lg text-center transition-colors {isDragging
						? 'border-primary bg-primary-tint/30'
						: 'border-outline-variant bg-surface-container-low hover:border-primary'}"
				>
					<FileUp class="size-7 text-primary" aria-hidden="true" />
					<span class="font-heading text-title-md font-semibold text-on-surface">
						{tr('import.dropTitle')}
					</span>
					<span class="text-body-sm text-on-surface-variant">
						Upload one or multiple Excel (<span class="tabular-mono">.xlsx, .xls, .csv</span>), PDF (<span class="tabular-mono">.pdf</span>), or bill images (<span class="tabular-mono">.png, .jpg, .webp</span>) · Drag, browse, or paste (<kbd class="tabular-mono">Ctrl+V</kbd>)
					</span>
					<input
						id="bill-file-input"
						type="file"
						multiple
						accept=".xlsx,.xls,.csv,.tsv,.pdf,.png,.jpg,.jpeg,.webp,.bmp"
						class="sr-only"
						onchange={handleFileSelect}
					/>
				</label>

				{#if uploadedFiles.length > 0}
					<div class="space-y-2">
						{#each uploadedFiles as fileEntry (fileEntry.id)}
							<div
								class="flex flex-wrap items-center justify-between gap-gutter-sm rounded-sm border px-gutter-md py-gutter-sm {fileEntry.status ===
								'error'
									? 'border-error/40 bg-error-container/30'
									: activeFile?.id === fileEntry.id
										? 'border-primary/40 bg-primary-tint/55'
										: 'border-outline-variant bg-surface-container-low'}"
							>
								<button
									type="button"
									onclick={() => selectActiveFile(fileEntry.id)}
									class="flex min-w-0 flex-1 cursor-pointer items-center gap-gutter-sm text-left"
								>
									{#if fileEntry.sourceKind === 'image'}
										<ImageIcon class="size-5 shrink-0 text-primary" aria-hidden="true" />
									{:else if fileEntry.sourceKind === 'pdf'}
										<FileText class="size-5 shrink-0 text-primary" aria-hidden="true" />
									{:else}
										<FileSpreadsheet class="size-5 shrink-0 text-primary" aria-hidden="true" />
									{/if}
									<div class="min-w-0">
										<div class="truncate text-body-sm font-semibold text-on-surface">{fileEntry.name}</div>
										<div class="tabular-mono text-mono-sm text-on-surface-variant">
											{fileEntry.sizeLabel} · {fileEntry.rowCount} line items
											{#if fileEntry.sourceBadge}
												· {fileEntry.sourceBadge}
											{/if}
											{#if fileEntry.analysis && fileEntry.analysis.cleanupStats.preambleRowsSkipped > 0}
												· {fileEntry.analysis.cleanupStats.preambleRowsSkipped} header rows cleaned
											{/if}
											{#if fileEntry.analysis && fileEntry.analysis.skippedBlankRows > 0}
												· {fileEntry.analysis.skippedBlankRows} blank rows cleaned
											{/if}
										</div>
									</div>
								</button>
								<div class="flex items-center gap-2">
									{#if fileEntry.sheets.length > 1}
										<select
											aria-label={`Select worksheet for ${fileEntry.name}`}
											value={fileEntry.activeSheetIndex}
											onchange={(e) => selectSheet(fileEntry.id, Number(e.currentTarget.value))}
											class="h-7 rounded-sm border border-outline-variant bg-surface px-2 text-label-sm text-on-surface"
										>
											{#each fileEntry.sheets as sheet, idx (sheet.name + idx)}
												<option value={idx}>{sheet.name}</option>
											{/each}
										</select>
									{/if}
									{#if fileEntry.status === 'error'}
										<Badge class="bg-error-container text-on-error-container">Error</Badge>
									{:else if fileEntry.status === 'parsing' || parsing}
										<Badge class="bg-warning-container text-on-warning-container">Parsing…</Badge>
									{:else}
										<Badge class="bg-success-container text-on-success-container">Parsed</Badge>
									{/if}
									<button
										type="button"
										aria-label={`Remove ${fileEntry.name}`}
										title={`Remove ${fileEntry.name}`}
										onclick={() => requestRemoveFile(fileEntry.id, fileEntry.name)}
										class="inline-flex size-7 cursor-pointer items-center justify-center rounded-sm text-on-surface-variant hover:bg-error-container hover:text-error"
									>
										<X class="size-4" aria-hidden="true" />
									</button>
								</div>
							</div>
						{/each}
					</div>
				{/if}

				{#if previewDataUrl}
					<div class="flex items-start justify-between gap-gutter-md rounded-sm border border-outline-variant bg-surface-container-low p-gutter-sm">
						<button
							type="button"
							onclick={() => (previewZoomed = !previewZoomed)}
							class="cursor-pointer overflow-hidden rounded-sm border border-outline-variant bg-surface text-left"
						>
							<img
								src={previewDataUrl}
								alt={`Uploaded bill preview: ${activeFile?.name ?? 'document'}`}
								class={previewZoomed ? 'max-h-[480px] w-auto object-contain' : 'h-24 w-auto object-contain'}
							/>
						</button>
						<div class="flex flex-1 flex-col items-end gap-1 text-right">
							<span class="text-label-sm font-semibold text-on-surface">Uploaded Bill Preview</span>
							<span class="text-body-sm text-on-surface-variant">
								Click image to {previewZoomed ? 'shrink' : 'expand'} for visual verification
							</span>
						</div>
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

		<!-- Total-Row Self-Verification Banner -->
		{#if liveTotalCheck}
			{@const tc = liveTotalCheck}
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

		<!-- Editable Extracted Text (PDF / OCR) -->
		{#if showRawTextEditor}
			<section class="space-y-gutter-sm rounded-card border border-outline-variant bg-surface p-gutter-lg">
				<div class="flex flex-wrap items-center justify-between gap-gutter-sm">
					<div>
						<h2 class="font-heading text-headline-md font-semibold text-on-surface">
							Extracted Document Text (PDF / Image OCR)
						</h2>
						<p class="text-body-sm text-on-surface-variant">
							Fix any OCR typo or paste bill lines, then click Re-parse Text to refresh the table below.
						</p>
					</div>
					<Button type="button" size="sm" class="rounded-sm" onclick={reparseExtractedText}>
						Re-parse Text
					</Button>
				</div>
				<textarea
					rows={7}
					bind:value={rawExtractedText}
					aria-label="Extracted document text"
					placeholder="SKU   Product Name   Qty   Rate   Amount&#10;PLM-101   UPVC Pipe 1in   10   245   2450"
					class="tabular-mono w-full rounded-sm border border-outline-variant bg-surface-container-low p-gutter-sm text-mono-sm text-on-surface"
				></textarea>
			</section>
		{/if}

		<!-- Interactive Excel Schema Mapper -->
		{#if analysis && showSchemaMapper}
			{@const canRemapColumns = Boolean(activeFile && rawMatrices.has(activeFile.id))}
			<section class="space-y-gutter-sm rounded-card border border-outline-variant bg-surface p-gutter-lg">
				<div>
					<h2 class="font-heading text-headline-md font-semibold text-on-surface">
						{tr('import.schemaTitle')}
					</h2>
					<p class="text-body-sm text-on-surface-variant">
						{tr('import.schemaSubtitle')}
					</p>
					{#if !canRemapColumns}
						<p
							role="status"
							class="mt-gutter-xs rounded-sm border border-warning/40 bg-warning-container/40 px-gutter-sm py-gutter-xs text-body-sm text-on-warning-container"
						>
							Re-upload file to change column mapping — inline row edits still work.
						</p>
					{/if}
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
								disabled={!canRemapColumns}
								onchange={(e) =>
									updateColumnMapping(col.index, e.currentTarget.value as CanonicalColumn)}
								class="mt-1 h-8 rounded-sm border border-outline-variant bg-surface px-2 text-body-sm text-on-surface disabled:cursor-not-allowed disabled:opacity-60"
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

			<div class="flex flex-wrap items-center justify-between gap-gutter-sm border-b border-outline-variant bg-surface-container-low px-gutter-lg py-gutter-sm">
				<div class="flex items-center gap-1" role="group" aria-label="Purchase GST Mode">
					<span class="mr-1 text-label-sm font-semibold text-on-surface-variant uppercase">Purchase GST:</span>
					<Button
						type="button"
						size="sm"
						variant={purchaseGstMode === 'exclusive' ? 'default' : 'outline'}
						aria-pressed={purchaseGstMode === 'exclusive'}
						class="h-7 rounded-sm px-2.5 text-label-sm"
						onclick={() => setPurchaseGstMode('exclusive')}
					>
						GST Exclusive
					</Button>
					<Button
						type="button"
						size="sm"
						variant={purchaseGstMode === 'inclusive' ? 'default' : 'outline'}
						aria-pressed={purchaseGstMode === 'inclusive'}
						class="h-7 rounded-sm px-2.5 text-label-sm"
						onclick={() => setPurchaseGstMode('inclusive')}
					>
						GST Inclusive
					</Button>
				</div>
				{#if activeRows.length > 0}
					<div class="flex flex-wrap items-center gap-1" role="group" aria-label="Apply GST rate to rows without tax">
						<span class="mr-1 text-label-sm text-on-surface-variant">
							Apply to 0% rows ({rowsWithoutGstCount}):
						</span>
						{#each BULK_GST_RATES_BPS as bps (bps)}
							<Button
								type="button"
								size="sm"
								variant="outline"
								class="tabular-mono h-7 rounded-sm bg-surface px-2 text-mono-sm"
								disabled={rowsWithoutGstCount === 0}
								onclick={() => applyBulkGstRate(bps)}
							>
								{bps / 100}%
							</Button>
						{/each}
					</div>
				{/if}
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
							<th scope="col" class="w-20 px-gutter-sm py-2 text-right text-label-sm font-semibold text-on-surface-variant uppercase">GST %</th>
							<th scope="col" class="w-24 px-gutter-sm py-2 text-right text-label-sm font-semibold text-on-surface-variant uppercase">GST ₹</th>
							<th scope="col" class="w-28 px-gutter-md py-2 text-right text-label-sm font-semibold text-on-surface-variant uppercase">{tr('import.sellPrice')}</th>
							<th scope="col" class="px-gutter-md py-2 text-label-sm font-semibold text-on-surface-variant uppercase">{tr('import.dbMatch')}</th>
							<th scope="col" class="w-12 px-gutter-sm py-2"><span class="sr-only">Skip</span></th>
						</tr>
					</thead>
					<tbody class="divide-y divide-outline-variant">
						{#if pagedRows.length === 0}
							<tr>
								<td colspan={10} class="px-gutter-lg py-gutter-xl text-center text-body-sm text-on-surface-variant">
									{tr('import.emptyTable')}
								</td>
							</tr>
						{:else}
							{#each pagedRows as row (row.id)}
								{@const isOpen = expandedRowId === row.id}
								<tr
									class="transition-colors {rowCommitErrors[row.id]
										? 'bg-error-container/25 hover:bg-error-container/35'
										: row.dbMatch === 'review'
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
											{#if rowCommitErrors[row.id]}
												<Badge
													class="h-auto max-w-full whitespace-normal bg-error-container text-left text-on-error-container"
													role="alert"
												>
													{rowCommitErrors[row.id]}
												</Badge>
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
									<td class="px-gutter-sm py-2.5 text-right">
										<input
											type="number"
											min={0}
											max={100}
											step="0.5"
											value={row.taxRateBps / 100}
											aria-label={`GST rate for ${row.sku}`}
											onchange={(e) => updateRowField(row.id, 'taxRate', e.currentTarget.value)}
											class="tabular-mono w-16 rounded-sm border border-outline-variant bg-surface px-1.5 py-1 text-right text-mono-sm"
										/>
									</td>
									<td class="tabular-mono px-gutter-sm py-2.5 text-right text-mono-sm text-on-surface-variant">
										₹{formatMinorUnits(row.purchaseGstMinor)}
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
										<td colspan={10} class="px-gutter-xl py-2.5 text-body-sm text-on-surface-variant">
											Raw row #{row.rowNumber}:
											<span class="tabular-mono text-mono-sm text-on-surface">"{row.rawLine}"</span>
											· <span class="tabular-mono text-mono-sm">Taxable: ₹{formatMinorUnits(row.taxableAmountMinor)} · GST ({row.taxRateBps / 100}%): ₹{formatMinorUnits(row.purchaseGstMinor)} · Landed/unit: ₹{formatMinorUnits(row.landedUnitCostMinor)}</span>
											{#if row.existingStock !== null}
												· Current stock: <span class="tabular-mono font-semibold">{row.existingStock}</span> →
												New stock: <span class="tabular-mono font-semibold text-success">{row.existingStock + row.qty}</span>
											{:else}
												<span class="ml-2 inline-flex items-center gap-1.5">
													· New item unit:
													<select
														aria-label={`Unit for ${row.sku}`}
														value={row.unit}
														onchange={(e) => updateRowField(row.id, 'unit', e.currentTarget.value)}
														class="h-7 rounded-sm border border-outline-variant bg-surface px-1.5 text-label-sm text-on-surface"
													>
														{#each PRODUCT_UNIT_GROUPS as grp (grp.label)}
															<optgroup label={grp.label}>
																{#each grp.units as u (u.value)}
																	<option value={u.value}>{u.label}</option>
																{/each}
															</optgroup>
														{/each}
													</select>
													· Reorder: {row.reorderLevel}
												</span>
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
	{#snippet pageFooter()}
		<div class="flex flex-wrap items-center justify-between gap-gutter-md">
			<div class="flex flex-wrap items-center gap-gutter-sm text-body-sm">
				<span><strong class="tabular-mono text-mono-md">{activeRows.length}</strong> items extracted</span>
				<span class="text-on-surface-variant">·</span>
				<span class="tabular-mono text-mono-sm text-on-surface-variant">
					Taxable: <strong class="text-on-surface">₹{formatMinorUnits(totalTaxableMinor)}</strong>
					· Input GST: <strong class="text-on-surface">₹{formatMinorUnits(totalGstMinor)}</strong>
					· Bill Total: <strong class="text-on-surface">₹{formatMinorUnits(billTotalMinor)}</strong>
				</span>
			</div>
			<div class="flex items-center gap-gutter-sm">
				<Button type="button" variant="outline" size="sm" class="min-h-9 rounded-sm" onclick={requestCancel}>{tr('common.cancel')}</Button>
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

	<Dialog bind:open={isDiscardDialogOpen, setDiscardDialogOpen}>
		<DialogContent class="gap-gutter-md rounded-card sm:max-w-md">
			<DialogHeader>
				<DialogTitle class="font-heading text-headline-md">
					{#if pendingDiscard?.kind === 'remove-file'}
						Remove {pendingDiscard.fileName}?
					{:else if pendingDiscard?.kind === 'cancel'}
						Discard uncommitted items?
					{:else}
						Clear upload buffer?
					{/if}
				</DialogTitle>
				<DialogDescription class="text-body-sm text-on-surface-variant">
					These {discardCount} extracted item(s) have not been added to inventory yet. Clearing will discard them. Are you sure you want to clear?
				</DialogDescription>
			</DialogHeader>
			<DialogFooter class="border-outline-variant bg-surface-container-low">
				<Button
					type="button"
					variant="outline"
					size="sm"
					class="rounded-sm"
					onclick={() => (pendingDiscard = null)}
				>
					Keep Items
				</Button>
				<Button
					type="button"
					variant="destructive"
					size="sm"
					class="rounded-sm"
					onclick={confirmDiscard}
				>
					Discard & Clear
				</Button>
			</DialogFooter>
		</DialogContent>
	</Dialog>

