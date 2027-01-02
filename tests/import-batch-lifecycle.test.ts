import { describe, expect, it } from 'vitest';
import {
	countUncommittedRowsForFile,
	hasUncommittedImportRows,
	pruneCommittedRows,
	type UploadedImportFile
} from '../src/lib/features/inventory/import-batch';
import type { ExtractedImportRow } from '../src/lib/features/inventory/import-engine';

function makeFile(id: string, name: string, rowCount = 1): UploadedImportFile {
	return {
		id,
		name,
		sizeLabel: '12 KB',
		sourceKind: 'spreadsheet',
		sourceBadge: 'Spreadsheet',
		status: 'parsed',
		error: '',
		rowCount,
		sheets: [],
		activeSheetIndex: 0,
		rawExtractedText: '',
		previewDataUrl: null,
		analysis: null
	};
}

function makeRow(id: string, sourceFile: string, sku: string): ExtractedImportRow {
	return {
		id,
		rowNumber: 2,
		rawLine: sku,
		sku,
		name: `Item ${sku}`,
		category: 'General',
		unit: 'pcs',
		qty: 5,
		unitCostMinor: 10_000,
		sellPriceMinor: 12_000,
		discountBps: 0,
		taxRateBps: 1800,
		taxableAmountMinor: 50_000,
		purchaseGstMinor: 9_000,
		purchaseGstMode: 'exclusive',
		landedUnitCostMinor: 11_800,
		reorderLevel: 2,
		lineTotalMinor: 59_000,
		dbMatch: 'new',
		matchedProductId: null,
		existingStock: null,
		warning: null,
		skipped: false,
		sourceFile
	};
}

describe('Import batch lifecycle helpers (Issue #72)', () => {
	it('detects uncommitted rows overall and per file', () => {
		const rows = [
			makeRow('f1-r1', 'f1', 'SKU-1'),
			makeRow('f2-r1', 'f2', 'SKU-2'),
			makeRow('f2-r2', 'f2', 'SKU-3')
		];

		expect(hasUncommittedImportRows([])).toBe(false);
		expect(hasUncommittedImportRows(rows)).toBe(true);
		expect(countUncommittedRowsForFile(rows, 'f1')).toBe(1);
		expect(countUncommittedRowsForFile(rows, 'f2')).toBe(2);
		expect(countUncommittedRowsForFile(rows, 'missing')).toBe(0);
	});

	it('clears all files and rows when every row commits', () => {
		const files = [makeFile('f1', 'bill-1.xlsx', 1), makeFile('f2', 'bill-2.pdf', 1)];
		const rows = [makeRow('f1-r1', 'f1', 'SKU-1'), makeRow('f2-r1', 'f2', 'SKU-2')];

		const result = pruneCommittedRows(files, rows, new Set(['f1-r1', 'f2-r1']));

		expect(result).toEqual({ files: [], rows: [] });
	});

	it('removes only fully committed files and rows on partial commit', () => {
		const fileA = makeFile('f1', 'bill-a.xlsx', 1);
		const fileB = makeFile('f2', 'bill-b.xlsx', 2);
		const rowA1 = makeRow('f1-r1', 'f1', 'SKU-A1');
		const rowB1 = makeRow('f2-r1', 'f2', 'SKU-B1');
		const rowB2 = makeRow('f2-r2', 'f2', 'SKU-B2');

		const result = pruneCommittedRows([fileA, fileB], [rowA1, rowB1, rowB2], new Set(['f1-r1', 'f2-r1']));

		expect(result.files).toEqual([fileB]);
		expect(result.rows).toEqual([rowB2]);
	});

	it('preserves all files and rows untouched when zero rows commit', () => {
		const files = [makeFile('f1', 'bill-1.xlsx', 1), makeFile('f2', 'bad-bill.pdf', 0)];
		const rows = [makeRow('f1-r1', 'f1', 'SKU-1')];

		const result = pruneCommittedRows(files, rows, new Set());

		expect(result.files).toEqual(files);
		expect(result.rows).toEqual(rows);
	});
});
