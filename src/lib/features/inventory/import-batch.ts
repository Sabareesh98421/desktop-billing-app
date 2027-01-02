import type { ExtractedImportRow, ImportAnalysis, WorkbookSheet } from './import-engine';
import { detectImageFormat } from './ocr-client';

export type ImportFileKind = 'spreadsheet' | 'pdf' | 'image';

export interface UploadedImportFile {
	id: string;
	name: string;
	sizeLabel: string;
	sourceKind: ImportFileKind;
	sourceBadge: string;
	status: 'parsing' | 'parsed' | 'error';
	error: string;
	rowCount: number;
	sheets: WorkbookSheet[];
	activeSheetIndex: number;
	rawExtractedText: string;
	previewDataUrl: string | null;
	analysis: ImportAnalysis | null;
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04]; // PK..
const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

function hasPrefix(bytes: Uint8Array, magic: number[]): boolean {
	if (bytes.length < magic.length) return false;
	for (let i = 0; i < magic.length; i++) {
		if (bytes[i] !== magic[i]) return false;
	}
	return true;
}

export function formatFileSize(bytes: number): string {
	return bytes >= 1024 * 1024
		? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
		: `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Validate file size and magic bytes before parsing (Agents.md §5.3).
 * Never trusts file extension alone.
 */
export function detectValidatedImportKind(
	bytes: Uint8Array,
	fileName: string,
	mimeType: string,
	maxBytes: number
): { ok: true; kind: ImportFileKind } | { ok: false; error: string } {
	if (bytes.byteLength === 0) {
		return { ok: false, error: 'Selected file is empty.' };
	}
	if (bytes.byteLength > maxBytes) {
		const mb = Math.round(maxBytes / (1024 * 1024));
		return { ok: false, error: `File exceeds the ${mb} MB security size limit.` };
	}

	const lower = fileName.toLowerCase();

	if (hasPrefix(bytes, PDF_MAGIC)) {
		return { ok: true, kind: 'pdf' };
	}
	if (lower.endsWith('.pdf') || mimeType === 'application/pdf') {
		return { ok: false, error: 'Invalid PDF file (failed %PDF- magic-byte check).' };
	}

	if (detectImageFormat(bytes) !== null) {
		return { ok: true, kind: 'image' };
	}
	if (/\.(png|jpe?g|webp|bmp)$/i.test(lower) || mimeType.startsWith('image/')) {
		return { ok: false, error: 'Invalid image file (failed PNG/JPEG/WebP/BMP magic-byte check).' };
	}

	if (hasPrefix(bytes, ZIP_MAGIC)) {
		if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
			return { ok: true, kind: 'spreadsheet' };
		}
		return { ok: false, error: 'ZIP archives are only accepted as Excel (.xlsx) workbooks.' };
	}

	if (hasPrefix(bytes, OLE2_MAGIC)) {
		if (lower.endsWith('.xls')) {
			return { ok: true, kind: 'spreadsheet' };
		}
		return { ok: false, error: 'Binary OLE2 document is only supported for legacy .xls workbooks.' };
	}

	if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.xls')) {
		// Reject binary executables/blobs masquerading as CSV/TSV/HTML-XLS
		const sampleLen = Math.min(bytes.length, 512);
		for (let i = 0; i < sampleLen; i++) {
			if (bytes[i] === 0x00) {
				return { ok: false, error: 'Binary file rejected — expected text CSV/TSV or valid Excel file.' };
			}
		}
		return { ok: true, kind: 'spreadsheet' };
	}

	if (lower.endsWith('.xlsx')) {
		return { ok: false, error: 'Invalid Excel (.xlsx) file (missing ZIP magic bytes).' };
	}

	return {
		ok: false,
		error:
			'Unsupported file type. Upload Excel (.xlsx, .xls, .csv, .tsv), PDF (.pdf), or a bill image (.png, .jpg, .webp, .bmp).'
	};
}

/** Remove one uploaded file and all rows extracted from it. */
export function removeFileFromBatch(
	files: UploadedImportFile[],
	rows: ExtractedImportRow[],
	fileId: string
): { files: UploadedImportFile[]; rows: ExtractedImportRow[] } {
	return {
		files: files.filter((f) => f.id !== fileId),
		rows: rows.filter((r) => r.sourceFile !== fileId)
	};
}

/** Clear all uploaded files and rows cleanly. */
export function clearImportBatch(): {
	files: UploadedImportFile[];
	rows: ExtractedImportRow[];
} {
	return { files: [], rows: [] };
}

/** True when any extracted rows remain uncommitted in the import buffer. */
export function hasUncommittedImportRows(rows: readonly ExtractedImportRow[]): boolean {
	return rows.length > 0;
}

/** Count uncommitted rows belonging to a specific uploaded file. */
export function countUncommittedRowsForFile(
	rows: readonly ExtractedImportRow[],
	fileId: string
): number {
	return rows.filter((r) => r.sourceFile === fileId).length;
}

/**
 * Remove committed rows and any file with zero remaining uncommitted rows.
 * Preserves everything untouched when nothing committed.
 */
export function pruneCommittedRows(
	files: readonly UploadedImportFile[],
	rows: readonly ExtractedImportRow[],
	committedRowIds: ReadonlySet<string>
): { files: UploadedImportFile[]; rows: ExtractedImportRow[] } {
	if (committedRowIds.size === 0) {
		return { files: [...files], rows: [...rows] };
	}
	const remainingRows = rows.filter((r) => !committedRowIds.has(r.id));
	const filesWithRemainingRows = new Set(remainingRows.map((r) => r.sourceFile));
	return {
		files: files.filter((f) => filesWithRemainingRows.has(f.id)),
		rows: remainingRows
	};
}
