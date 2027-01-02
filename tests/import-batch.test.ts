import { describe, expect, it } from 'vitest';
import {
	clearImportBatch,
	detectValidatedImportKind,
	removeFileFromBatch,
	type UploadedImportFile
} from '../src/lib/features/inventory/import-batch';
import type { ExtractedImportRow } from '../src/lib/features/inventory/import-engine';

const MAX_BYTES = 10 * 1024 * 1024;

function makeFile(id: string, name: string): UploadedImportFile {
	return {
		id,
		name,
		sizeLabel: '8 KB',
		sourceKind: 'spreadsheet',
		sourceBadge: 'Spreadsheet',
		status: 'parsed',
		error: '',
		rowCount: 1,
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

describe('Multi-file import batch & security magic-byte checks (Issues #11 & #5)', () => {
	it('validates file magic bytes and enforces max file size limit', () => {
		const pdfBytes = new TextEncoder().encode('%PDF-1.4\nbody');
		expect(detectValidatedImportKind(pdfBytes, 'bill.pdf', 'application/pdf', MAX_BYTES)).toEqual({
			ok: true,
			kind: 'pdf'
		});

		// Spoofed PDF extension with plain text bytes must be rejected
		const fakePdf = new TextEncoder().encode('not a real pdf');
		expect(
			detectValidatedImportKind(fakePdf, 'fake.pdf', 'application/pdf', MAX_BYTES).ok
		).toBe(false);

		// Spoofed XLSX extension without PK ZIP magic must be rejected
		expect(
			detectValidatedImportKind(fakePdf, 'fake.xlsx', '', MAX_BYTES).ok
		).toBe(false);

		// Valid PNG magic bytes accepted
		const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
		expect(detectValidatedImportKind(png, 'bill.png', 'image/png', MAX_BYTES)).toEqual({
			ok: true,
			kind: 'image'
		});

		// Oversized file rejected
		const oversized = new Uint8Array(100);
		expect(detectValidatedImportKind(oversized, 'big.csv', 'text/csv', 50).ok).toBe(false);

		// Binary executable disguised as CSV rejected (null bytes)
		const binAsCsv = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x01]);
		expect(detectValidatedImportKind(binAsCsv, 'evil.csv', 'text/csv', MAX_BYTES).ok).toBe(false);
	});

	it('removes a single uploaded file and only its rows in a multi-file batch', () => {
		const files = [makeFile('f1', 'bill-1.xlsx'), makeFile('f2', 'bill-2.pdf')];
		const rows = [
			makeRow('f1-r1', 'f1', 'SKU-1'),
			makeRow('f2-r1', 'f2', 'SKU-2'),
			makeRow('f2-r2', 'f2', 'SKU-3')
		];

		const afterRemove = removeFileFromBatch(files, rows, 'f1');
		expect(afterRemove.files.map((f) => f.id)).toEqual(['f2']);
		expect(afterRemove.rows.map((r) => r.sku)).toEqual(['SKU-2', 'SKU-3']);

		const cleared = clearImportBatch();
		expect(cleared.files).toEqual([]);
		expect(cleared.rows).toEqual([]);
	});
});
