import type { Product } from '../../domain';
import { ALLOWED_PRODUCT_UNITS, normalizeProductUnit } from './presentation';
import { extractBillMetadataFromMatrix, type BillMetadata } from './text-parser';
import { parseLegacyXlsWorkbook } from './xls-parser';

export interface WorkbookSheet {
	name: string;
	matrix: string[][];
}

export type PurchaseGstMode = 'exclusive' | 'inclusive';

export interface PurchaseLineAmounts {
	taxableAmountMinor: number;
	purchaseGstMinor: number;
	lineTotalMinor: number;
	landedUnitCostMinor: number;
}

export type CanonicalColumn =
	| 'sku'
	| 'name'
	| 'category'
	| 'unit'
	| 'qty'
	| 'unitCost'
	| 'sellPrice'
	| 'discountRate'
	| 'taxRate'
	| 'cgstRate'
	| 'sgstRate'
	| 'igstRate'
	| 'taxableAmount'
	| 'gstAmount'
	| 'reorderLevel'
	| 'lineTotal'
	| 'ignore';

export interface CleanupStats {
	preambleRowsSkipped: number;
	blankRowsRemoved: number;
	formulasSanitized: number;
	unitsNormalized: number;
	duplicateSkusMerged: number;
	junkRowsRemoved: number;
}

export interface DetectedColumn {
	index: number;
	header: string;
	mappedTo: CanonicalColumn;
	sampleValue: string;
}

export interface TotalRowCheck {
	rowNumber: number;
	label: string;
	sheetQty: number | null;
	computedQty: number;
	qtyMatched: boolean | null;
	sheetAmountMinor: number | null;
	computedAmountMinor: number;
	amountDeltaMinor: number | null;
	status: 'verified' | 'mismatch' | 'not-found';
}

export interface ExtractedImportRow {
	id: string;
	rowNumber: number;
	rawLine: string;
	sku: string;
	name: string;
	category: string;
	unit: string;
	qty: number;
	unitCostMinor: number;
	sellPriceMinor: number;
	discountBps: number;
	taxRateBps: number;
	taxableAmountMinor: number;
	purchaseGstMinor: number;
	purchaseGstMode: PurchaseGstMode;
	landedUnitCostMinor: number;
	reorderLevel: number;
	lineTotalMinor: number;
	sourceFile?: string;
	dbMatch: 'matched' | 'new' | 'review';
	matchedProductId: string | null;
	existingStock: number | null;
	warning: string | null;
	skipped: boolean;
}

export interface ImportAnalysis {
	headers: string[];
	columns: DetectedColumn[];
	rows: ExtractedImportRow[];
	totalCheck: TotalRowCheck;
	cleanedRowCount: number;
	skippedBlankRows: number;
	headerRowIndex: number;
	metadata: BillMetadata;
	cleanupStats: CleanupStats;
}

/** Strip spreadsheet formula-injection prefixes and clean whitespace. */
export function cleanCellText(raw: string): string {
	let s = raw.replace(/\u00a0/g, ' ').trim();
	while (/^[=+\-@]/.test(s)) {
		s = s.slice(1).trim();
	}
	return s;
}

/** Parse currency/numeric text (e.g. "₹1,480.50", "Rs. 245", "18%") into integer minor units (paise). */
export function parseMoneyToMinor(raw: string): number | null {
	const cleaned = raw
		.replace(/[₹$,\s]/g, '')
		.replace(/^rs\.?/i, '')
		.trim();
	if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(cleaned)) return null;
	const num = Number(cleaned);
	if (!Number.isFinite(num) || num < 0) return null;
	const value = Math.round(num * 100);
	return Number.isSafeInteger(value) ? value : null;
}

export function parseIntClean(raw: string): number | null {
	const cleaned = raw.replace(/[,\s]/g, '').trim();
	if (!/^\d+(?:\.0+)?$/.test(cleaned)) return null;
	const n = Math.trunc(Number(cleaned));
	return Number.isSafeInteger(n) ? n : null;
}

/** Parse combined quantity + unit values like "50 PCS", "40 REAMS", or plain "12". */
export function parseQtyAndUnit(raw: string): { qty: number | null; unit: string | null } {
	const trimmed = raw.replace(/\u00a0/g, ' ').trim();
	if (!trimmed) return { qty: null, unit: null };
	const plain = parseIntClean(trimmed);
	if (plain !== null) return { qty: plain, unit: null };
	const m = trimmed.match(/^([\d,]+(?:\.0+)?)\s+([A-Za-z][A-Za-z0-9./-]{0,15})$/);
	if (!m) return { qty: null, unit: null };
	const qty = parseIntClean(m[1]);
	return { qty, unit: qty !== null ? normalizeUnit(m[2]) : null };
}

export function normalizeUnit(raw: string): string {
	const cleaned = raw.trim().toLowerCase();
	if (!cleaned || /\d/.test(cleaned)) return 'pcs';
	const normalized = normalizeProductUnit(cleaned);
	return ALLOWED_PRODUCT_UNITS.has(normalized) ? normalized : 'pcs';
}

export function parseDiscountToBps(raw: string): number {
	const cleaned = raw.replace(/[%\s]/g, '').trim();
	if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(cleaned)) return 0;
	const num = Number(cleaned);
	if (!Number.isFinite(num) || num < 0 || num > 100) return 0;
	return Math.round(num * 100);
}

export function parseTaxRateToBps(raw: string): number {
	const cleaned = raw.replace(/[%\s]/g, '').trim();
	if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(cleaned)) return 0;
	const num = Number(cleaned);
	if (!Number.isFinite(num) || num < 0 || num > 100) return 0;
	return Math.round(num * 100);
}

/** Infer canonical inventory column from arbitrary user Excel/CSV header names. */
export function inferColumnRole(header: string): CanonicalColumn {
	const rawLower = header.toLowerCase();
	const h = rawLower.replace(/[^a-z0-9]+/g, ' ').trim();
	if (!h) return 'ignore';

	// Explicitly ignore non-inventory metadata & non-GST intermediate amount columns
	if (/^(hsn|hsn code|sac|batch|batch no|expiry|expiry date|exp|sl|sl no|s no|sr|sr no|#)$/.test(h)) {
		return 'ignore';
	}
	if (/^(gross amount|gross amt|gross|discount amt|discount amount|disc amt)$/.test(h)) {
		return 'ignore';
	}
	if (h.includes('cess')) {
		return 'ignore';
	}

	if (h.includes('taxable') && !rawLower.includes('%') && !h.includes('rate')) {
		return 'taxableAmount';
	}
	const looksLikeTaxAmount =
		/\b(?:amt|amount|val|value)\b/.test(h) && !rawLower.includes('%') && !h.includes('rate') && !h.includes('pct');
	if (/\bcgst\b/.test(h)) {
		return looksLikeTaxAmount ? 'gstAmount' : 'cgstRate';
	}
	if (/\b(?:sgst|utgst)\b/.test(h)) {
		return looksLikeTaxAmount ? 'gstAmount' : 'sgstRate';
	}
	if (/\bigst\b/.test(h)) {
		return looksLikeTaxAmount ? 'gstAmount' : 'igstRate';
	}
	if ((h.includes('tax') || h.includes('gst')) && (looksLikeTaxAmount || /^(?:total tax|total gst)$/.test(h))) {
		return 'gstAmount';
	}
	if (h.includes('tax') || h.includes('gst')) {
		return 'taxRate';
	}

	if (/^(sku|code|item code|part code|part no|barcode|product code)$/.test(h) || h.includes('sku')) {
		return 'sku';
	}
	if (
		/^(name|product|product name|product description|item|item name|description|particulars)$/.test(h) ||
		h.includes('product') ||
		h.includes('particular') ||
		h.includes('description')
	) {
		return 'name';
	}
	if (h.includes('category') || h.includes('group') || h.includes('brand') || h.includes('dept')) {
		return 'category';
	}
	if (/^(unit|uom|pack|measure)$/.test(h) || h.includes('unit')) {
		if (h.includes('price') || h.includes('cost') || h.includes('rate')) {
			return h.includes('cost') || h.includes('purchase') || h.includes('buy')
				? 'unitCost'
				: 'sellPrice';
		}
		return 'unit';
	}
	if (/^(qty|quantity|stock|opening stock|on hand|count|nos|pcs)$/.test(h) || h.includes('qty') || h.includes('stock')) {
		if (h.includes('reorder') || h.includes('min') || h.includes('alert')) return 'reorderLevel';
		return 'qty';
	}
	if (h.includes('reorder') || h.includes('min stock') || h.includes('restock') || h.includes('alert')) {
		return 'reorderLevel';
	}
	if (h.includes('cost') || h.includes('purchase') || h.includes('buy') || h.includes('landing')) {
		return 'unitCost';
	}
	if (
		/^(disc|discount|disc pct|discount pct|disc rate|discount rate)$/.test(h) ||
		((h.includes('disc') || h.includes('discount')) && rawLower.includes('%'))
	) {
		return 'discountRate';
	}
	if (
		/^(line total|line total inr|total|grand total|net total|net amount|amount|value|line amount)$/.test(h) ||
		h.includes('line total') ||
		h.includes('net total') ||
		h.includes('net amount') ||
		(h.includes('total') && !h.includes('tax') && !h.includes('discount'))
	) {
		return 'lineTotal';
	}
	if (h.includes('price') || h.includes('rate') || h.includes('mrp') || h.includes('sell')) {
		return 'sellPrice';
	}
	return 'ignore';
}

function isTotalRowLabel(cells: string[]): string | null {
	for (const cell of cells.slice(0, 3)) {
		const c = cell.trim().toLowerCase();
		if (/^(total|grand total|sub ?total|net total|bill total|sum)\b/.test(c)) {
			return cell.trim();
		}
	}
	return null;
}

/** Parse RFC-4180 style CSV/TSV/semicolon-delimited text into a 2D matrix of strings. */
export function parseCsvMatrix(text: string): string[][] {
	const cleaned = text.replace(/^\uFEFF/, '');
	const firstLine = cleaned.split(/\r?\n/, 1)[0] ?? '';
	const tabCount = (firstLine.match(/\t/g) ?? []).length;
	const commaCount = (firstLine.match(/,/g) ?? []).length;
	const semiCount = (firstLine.match(/;/g) ?? []).length;
	const delimiter =
		tabCount > commaCount && tabCount >= semiCount
			? '\t'
			: semiCount > commaCount && semiCount > tabCount
				? ';'
				: ',';

	const rows: string[][] = [];
	let currentRow: string[] = [];
	let currentCell = '';
	let inQuotes = false;

	for (let i = 0; i < cleaned.length; i++) {
		const ch = cleaned[i];
		if (inQuotes) {
			if (ch === '"' && cleaned[i + 1] === '"') {
				currentCell += '"';
				i++;
			} else if (ch === '"') {
				inQuotes = false;
			} else {
				currentCell += ch;
			}
		} else if (ch === '"') {
			inQuotes = true;
		} else if (ch === delimiter) {
			currentRow.push(currentCell);
			currentCell = '';
		} else if (ch === '\n') {
			currentRow.push(currentCell);
			rows.push(currentRow);
			currentRow = [];
			currentCell = '';
		} else if (ch !== '\r') {
			currentCell += ch;
		}
	}
	if (currentCell.length > 0 || currentRow.length > 0) {
		currentRow.push(currentCell);
		rows.push(currentRow);
	}
	return rows;
}

function isZipArchive(bytes: Uint8Array): boolean {
	return (
		bytes.length >= 4 &&
		bytes[0] === 0x50 &&
		bytes[1] === 0x4b &&
		bytes[2] === 0x03 &&
		bytes[3] === 0x04
	);
}

/** Zero-dependency multi-sheet XLSX (ZIP + XML) reader. */
export async function parseXlsxWorkbook(
	bytes: Uint8Array,
	inflateRaw?: (compressed: Uint8Array) => Promise<Uint8Array> | Uint8Array
): Promise<WorkbookSheet[]> {
	const files = await unzipEntries(bytes, inflateRaw);
	const lookup = (target: string) => {
		const lower = target.replace(/^\/+/, '').toLowerCase();
		for (const [key, val] of files.entries()) {
			if (key.toLowerCase() === lower) return val;
		}
		return undefined;
	};

	const sharedXml = lookup('xl/sharedStrings.xml');
	const sharedStrings = sharedXml ? parseSharedStrings(sharedXml) : [];
	const workbookXml = lookup('xl/workbook.xml');
	const relsXml = lookup('xl/_rels/workbook.xml.rels');

	const sheetTargets = resolveWorkbookSheetTargets(workbookXml, relsXml, files);
	const sheets: WorkbookSheet[] = [];
	for (const target of sheetTargets) {
		const xml = lookup(target.path);
		if (!xml) continue;
		const matrix = parseSheetXml(xml, sharedStrings);
		if (matrix.length > 0) {
			sheets.push({ name: target.name, matrix });
		}
	}

	if (sheets.length === 0) {
		throw new Error('Could not find any readable worksheet inside the Excel (.xlsx) file.');
	}
	return sheets;
}

/** Minimal zero-dependency XLSX (ZIP + XML) reader returning the first non-empty sheet. */
export async function parseXlsxMatrix(
	bytes: Uint8Array,
	inflateRaw?: (compressed: Uint8Array) => Promise<Uint8Array> | Uint8Array
): Promise<string[][]> {
	const sheets = await parseXlsxWorkbook(bytes, inflateRaw);
	return sheets[0].matrix;
}

/** Unified offline spreadsheet parser supporting .xlsx, .xls (BIFF8/HTML/XML), .csv, and .tsv. */
export async function parseSpreadsheetWorkbook(
	bytes: Uint8Array,
	fileName: string,
	inflateRaw?: (compressed: Uint8Array) => Promise<Uint8Array> | Uint8Array
): Promise<WorkbookSheet[]> {
	const lower = fileName.toLowerCase();
	if (lower.endsWith('.csv') || lower.endsWith('.tsv')) {
		const text = new TextDecoder('utf-8').decode(bytes);
		const matrix = parseCsvMatrix(text);
		return matrix.length > 0 ? [{ name: fileName, matrix }] : [];
	}
	if (isZipArchive(bytes)) {
		return parseXlsxWorkbook(bytes, inflateRaw);
	}
	if (lower.endsWith('.xls')) {
		return parseLegacyXlsWorkbook(bytes);
	}
	if (lower.endsWith('.xlsx')) {
		return parseXlsxWorkbook(bytes, inflateRaw);
	}
	throw new Error('Unsupported spreadsheet format. Use .xlsx, .xls, .csv, or .tsv.');
}

function resolveWorkbookSheetTargets(
	workbookXml: string | undefined,
	relsXml: string | undefined,
	files: Map<string, string>
): { name: string; path: string }[] {
	const relMap = new Map<string, string>();
	if (relsXml) {
		const relRe = /<Relationship\b([^>]+)\/?>/gi;
		let m: RegExpExecArray | null;
		while ((m = relRe.exec(relsXml)) !== null) {
			const attrs = m[1];
			const id = attrs.match(/\bId="([^"]+)"/)?.[1];
			const target = attrs.match(/\bTarget="([^"]+)"/)?.[1];
			if (id && target) {
				const normalized = target.startsWith('/')
					? target.slice(1)
					: target.startsWith('xl/')
						? target
						: `xl/${target.replace(/^\.\//, '')}`;
				relMap.set(id, normalized);
			}
		}
	}

	const ordered: { name: string; path: string }[] = [];
	if (workbookXml) {
		const sheetRe = /<sheet\b([^>]+)\/?>/gi;
		let m: RegExpExecArray | null;
		while ((m = sheetRe.exec(workbookXml)) !== null) {
			const attrs = m[1];
			const name = decodeXmlEntities(attrs.match(/\bname="([^"]+)"/)?.[1] ?? '');
			const rid = attrs.match(/\br:id="([^"]+)"/)?.[1];
			const path = rid ? relMap.get(rid) : undefined;
			if (path) {
				ordered.push({ name: name || `Sheet${ordered.length + 1}`, path });
			}
		}
	}

	if (ordered.length > 0) return ordered;

	const fallbackPaths = [...files.keys()]
		.filter((k) => /^xl\/worksheets\/[^/]+\.xml$/i.test(k))
		.sort();
	return fallbackPaths.map((path, i) => ({ name: `Sheet${i + 1}`, path }));
}

const MAX_UNCOMPRESSED_BYTES = 25 * 1024 * 1024;
const MAX_COLUMNS = 64;
const MAX_XML_ROWS = 1000;

async function defaultInflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
	if (typeof DecompressionStream !== 'undefined') {
		const ds = new DecompressionStream('deflate-raw');
		const writer = ds.writable.getWriter();
		const copy = new Uint8Array(compressed.byteLength);
		copy.set(compressed);
		void writer
			.write(copy)
			.then(() => writer.close())
			.catch(() => {});
		const reader = ds.readable.getReader();
		const chunks: Uint8Array[] = [];
		let total = 0;
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			total += value.byteLength;
			if (total > MAX_UNCOMPRESSED_BYTES) {
				await reader.cancel();
				throw new Error('Excel sheet exceeds 25 MB uncompressed safety limit.');
			}
			chunks.push(value);
		}
		const merged = new Uint8Array(total);
		let offset = 0;
		for (const c of chunks) {
			merged.set(c, offset);
			offset += c.byteLength;
		}
		return merged;
	}
	throw new Error('Deflate decompression is not available in this runtime.');
}

async function unzipEntries(
	data: Uint8Array,
	inflateFn?: (compressed: Uint8Array) => Promise<Uint8Array> | Uint8Array
): Promise<Map<string, string>> {
	const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
	const decoder = new TextDecoder('utf-8');
	const out = new Map<string, string>();
	const inflate = inflateFn ?? defaultInflateRaw;

	// Locate End of Central Directory (signature 0x06054b50)
	let eocdOffset = -1;
	const minOffset = Math.max(0, data.length - 65557);
	for (let i = data.length - 22; i >= minOffset; i--) {
		if (view.getUint32(i, true) === 0x06054b50) {
			eocdOffset = i;
			break;
		}
	}
	if (eocdOffset < 0) throw new Error('Invalid Excel (.xlsx) ZIP archive.');

	const entryCount = view.getUint16(eocdOffset + 10, true);
	let cdOffset = view.getUint32(eocdOffset + 16, true);

	for (let i = 0; i < entryCount; i++) {
		if (cdOffset + 46 > data.length || view.getUint32(cdOffset, true) !== 0x02014b50) break;
		const method = view.getUint16(cdOffset + 10, true);
		const compSize = view.getUint32(cdOffset + 20, true);
		const uncompSize = view.getUint32(cdOffset + 24, true);
		const nameLen = view.getUint16(cdOffset + 28, true);
		const extraLen = view.getUint16(cdOffset + 30, true);
		const commentLen = view.getUint16(cdOffset + 32, true);
		const localHeaderOffset = view.getUint32(cdOffset + 42, true);
		if (cdOffset + 46 + nameLen > data.length) break;
		const name = decoder.decode(data.subarray(cdOffset + 46, cdOffset + 46 + nameLen));
		cdOffset += 46 + nameLen + extraLen + commentLen;

		const lowerName = name.toLowerCase();
		const isWanted =
			lowerName === 'xl/sharedstrings.xml' ||
			lowerName === 'xl/workbook.xml' ||
			lowerName === 'xl/_rels/workbook.xml.rels' ||
			/^xl\/worksheets\/[^/]+\.xml$/.test(lowerName);
		if (!isWanted) continue;
		if (uncompSize > MAX_UNCOMPRESSED_BYTES || compSize === 0xffffffff) {
			throw new Error('Excel entry exceeds safety limits.');
		}
		if (
			localHeaderOffset + 30 > data.length ||
			view.getUint32(localHeaderOffset, true) !== 0x04034b50
		) {
			throw new Error('Corrupt Excel ZIP local header.');
		}

		const lhNameLen = view.getUint16(localHeaderOffset + 26, true);
		const lhExtraLen = view.getUint16(localHeaderOffset + 28, true);
		const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
		if (dataStart > data.length || dataStart + compSize > data.length) {
			throw new Error('Truncated Excel ZIP entry.');
		}
		const slice = data.subarray(dataStart, dataStart + compSize);

		if (method === 0) {
			out.set(name, decoder.decode(slice));
		} else if (method === 8) {
			const inflated = await inflate(slice);
			if (inflated.byteLength > MAX_UNCOMPRESSED_BYTES) {
				throw new Error('Excel sheet exceeds 25 MB uncompressed safety limit.');
			}
			out.set(name, decoder.decode(inflated));
		} else {
			throw new Error(`Unsupported ZIP compression method (${method}).`);
		}
	}
	return out;
}

function decodeXmlEntities(s: string): string {
	return s
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&amp;/g, '&');
}

function parseSharedStrings(xml: string): string[] {
	const strings: string[] = [];
	const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
	let match: RegExpExecArray | null;
	while ((match = siRegex.exec(xml)) !== null) {
		const parts: string[] = [];
		const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
		let tMatch: RegExpExecArray | null;
		while ((tMatch = tRegex.exec(match[1])) !== null) {
			parts.push(decodeXmlEntities(tMatch[1]));
		}
		strings.push(parts.join(''));
	}
	return strings;
}

function colRefToIndex(ref: string): number {
	const letters = ref.replace(/\d+$/, '');
	let idx = 0;
	for (let i = 0; i < letters.length; i++) {
		idx = idx * 26 + (letters.charCodeAt(i) - 64);
	}
	return Math.min(MAX_COLUMNS, Math.max(0, idx - 1));
}

function parseSheetXml(xml: string, sharedStrings: string[]): string[][] {
	const matrix: string[][] = [];
	const rowRegex = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
	let rowMatch: RegExpExecArray | null;
	while ((rowMatch = rowRegex.exec(xml)) !== null && matrix.length < MAX_XML_ROWS) {
		const row: string[] = [];
		const cellRegex = /<c\b([^>]*?)\/>|<c\b([^>]*)>([\s\S]*?)<\/c>/g;
		let cellMatch: RegExpExecArray | null;
		while ((cellMatch = cellRegex.exec(rowMatch[1])) !== null) {
			const attrs = cellMatch[1] ?? cellMatch[2] ?? '';
			const body = cellMatch[3] ?? '';
			const refMatch = attrs.match(/\br="([A-Z]+\d+)"/);
			const typeMatch = attrs.match(/\bt="([^"]+)"/);
			const colIdx = refMatch ? colRefToIndex(refMatch[1]) : Math.min(MAX_COLUMNS, row.length);
			if (colIdx >= MAX_COLUMNS) continue;
			const cellType = typeMatch ? typeMatch[1] : '';

			let value = '';
			if (body) {
				if (cellType === 'inlineStr') {
					const parts: string[] = [];
					const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
					let tm: RegExpExecArray | null;
					while ((tm = tRe.exec(body)) !== null) {
						parts.push(decodeXmlEntities(tm[1]));
					}
					value = parts.join('');
				} else {
					const v = body.match(/<v>([\s\S]*?)<\/v>/);
					if (v) {
						if (cellType === 's') {
							value = sharedStrings[Number(v[1])] ?? '';
						} else if (cellType === 'b') {
							value = v[1] === '1' ? 'TRUE' : 'FALSE';
						} else {
							value = decodeXmlEntities(v[1]);
						}
					}
				}
			}
			while (row.length < colIdx) row.push('');
			row[colIdx] = value;
		}
		if (row.some((c) => c.trim() !== '')) matrix.push(row);
	}
	return matrix;
}

/**
 * Analyze a raw 2D spreadsheet matrix:
 * 1. Detect headers & map columns automatically (accepting custom overrides).
 * 2. Clean up data (formula sanitization, currency stripping, SKU normalization).
 * 3. Extract any Total/Grand Total row and cross-check it mathematically against extracted line items!
 */
export function analyzeImportMatrix(
	matrix: string[][],
	existingProducts: Product[],
	customMapping?: Record<number, CanonicalColumn>,
	gstMode: PurchaseGstMode = 'exclusive'
): ImportAnalysis {
	const nonEmpty = matrix.filter((r) => r.some((c) => c.trim() !== ''));
	if (nonEmpty.length === 0) {
		return {
			headers: [],
			columns: [],
			rows: [],
			totalCheck: {
				rowNumber: 0,
				label: '',
				sheetQty: null,
				computedQty: 0,
				qtyMatched: null,
				sheetAmountMinor: null,
				computedAmountMinor: 0,
				amountDeltaMinor: null,
				status: 'not-found'
			},
			cleanedRowCount: 0,
			skippedBlankRows: matrix.length,
			headerRowIndex: 0,
			metadata: { supplierName: '', billRef: '', billDate: '' },
			cleanupStats: {
				preambleRowsSkipped: 0,
				blankRowsRemoved: matrix.length,
				formulasSanitized: 0,
				unitsNormalized: 0,
				duplicateSkusMerged: 0,
				junkRowsRemoved: 0
			}
		};
	}

	// Detect real table header row (skips supplier title / invoice preamble rows)
	let headerRowIndex = 0;
	let bestScore = -1;
	const scanLimit = Math.min(nonEmpty.length, 12);
	for (let r = 0; r < scanLimit; r++) {
		const roles = new Set<CanonicalColumn>();
		for (const cell of nonEmpty[r]) {
			const role = inferColumnRole(cleanCellText(cell));
			if (role !== 'ignore') roles.add(role);
		}
		const hasAnchor = roles.has('name') || roles.has('sku');
		const score = roles.size * 2 + (hasAnchor ? 1 : 0);
		if (roles.size >= 2 && score > bestScore) {
			bestScore = score;
			headerRowIndex = r;
		}
	}

	const metadata = extractBillMetadataFromMatrix(nonEmpty.slice(0, headerRowIndex));

	const headers = nonEmpty[headerRowIndex].map((h) => cleanCellText(h));
	const dataRows = nonEmpty.slice(headerRowIndex + 1);
	const columns: DetectedColumn[] = headers.map((header, index) => ({
		index,
		header,
		mappedTo: customMapping?.[index] ?? inferColumnRole(header),
		sampleValue: cleanCellText(dataRows[0]?.[index] ?? '')
	}));

	const colIndex = (role: CanonicalColumn) => columns.find((c) => c.mappedTo === role)?.index ?? -1;
	const colIndices = (role: CanonicalColumn) =>
		columns.filter((c) => c.mappedTo === role).map((c) => c.index);
	const skuCol = colIndex('sku');
	const nameCol = colIndex('name');
	const catCol = colIndex('category');
	const unitCol = colIndex('unit');
	const qtyCol = colIndex('qty');
	const costCol = colIndex('unitCost');
	const sellCol = colIndex('sellPrice');
	const discountCol = colIndex('discountRate');
	const taxCol = colIndex('taxRate');
	const cgstCols = colIndices('cgstRate');
	const sgstCols = colIndices('sgstRate');
	const igstCols = colIndices('igstRate');
	const taxableCol = colIndex('taxableAmount');
	const gstAmountCols = colIndices('gstAmount');
	const splitGstAmountCols = gstAmountCols.filter((c) =>
		/\b(?:cgst|sgst|utgst|igst)\b/i.test(columns[c]?.header ?? '')
	);
	const genericGstAmountCols = gstAmountCols.filter((c) => !splitGstAmountCols.includes(c));
	const reorderCol = colIndex('reorderLevel');
	const totalCol = colIndex('lineTotal');

	const skuMap = new Map<string, Product>();
	for (const p of existingProducts) {
		skuMap.set(p.sku.toUpperCase(), p);
	}

	const extracted: ExtractedImportRow[] = [];
	let totalRowMeta: { rowNumber: number; label: string; qty: number | null; amountMinor: number | null } | null =
		null;
	let cleanedRowCount = 0;
	let formulasSanitized = 0;
	let unitsNormalized = 0;
	let junkRowsRemoved = 0;

	for (let i = 0; i < dataRows.length && extracted.length < 500; i++) {
		const rawRow = dataRows[i];
		for (const rawCell of rawRow) {
			if (/^\s*[=+\-@]/.test(rawCell)) formulasSanitized++;
		}
		const cleanedCells = rawRow.map(cleanCellText);
		const totalLabel = isTotalRowLabel(cleanedCells);
		if (totalLabel) {
			const sheetQty = qtyCol >= 0 ? parseQtyAndUnit(cleanedCells[qtyCol] ?? '').qty : null;
			const amountSource =
				totalCol >= 0
					? cleanedCells[totalCol]
					: sellCol >= 0
						? cleanedCells[sellCol]
						: costCol >= 0
							? cleanedCells[costCol]
							: '';
			const sheetAmountMinor = parseMoneyToMinor(amountSource ?? '');
			totalRowMeta = {
				rowNumber: headerRowIndex + i + 2,
				label: totalLabel,
				qty: sheetQty,
				amountMinor: sheetAmountMinor
			};
			continue;
		}

		const name = nameCol >= 0 ? (cleanedCells[nameCol] ?? '').replace(/\s+/g, ' ').trim() : '';
		const rawSku = skuCol >= 0 ? (cleanedCells[skuCol] ?? '') : '';
		if (!name && !rawSku) {
			junkRowsRemoved++;
			continue;
		}

		cleanedRowCount++;
		const sku = (rawSku || `SKU-${String(i + 1).padStart(4, '0')}`)
			.replace(/\s+/g, '-')
			.toUpperCase();
		const category = catCol >= 0 ? (cleanedCells[catCol] || 'General').replace(/\s+/g, ' ').trim() : 'General';
		const qtyParsed = qtyCol >= 0 ? parseQtyAndUnit(cleanedCells[qtyCol] ?? '') : { qty: null, unit: null };
		const rawUnit = unitCol >= 0 ? cleanedCells[unitCol] ?? '' : qtyParsed.unit ?? '';
		const unit = normalizeUnit(rawUnit);
		if (rawUnit && rawUnit !== unit) unitsNormalized++;
		const qty = qtyParsed.qty ?? 0;
		const parsedCost = costCol >= 0 ? parseMoneyToMinor(cleanedCells[costCol] ?? '') : null;
		const parsedSell = sellCol >= 0 ? parseMoneyToMinor(cleanedCells[sellCol] ?? '') : null;
		const unitCostMinor = parsedCost ?? parsedSell ?? 0;
		const sellPriceMinor = parsedSell ?? parsedCost ?? 0;
		const discountBps = discountCol >= 0 ? parseDiscountToBps(cleanedCells[discountCol] ?? '') : 0;
		const parsedTaxableMinor =
			taxableCol >= 0 ? parseMoneyToMinor(cleanedCells[taxableCol] ?? '') : null;
		const sumMoneyCols = (cols: number[]): number | null => {
			const vals = cols
				.map((c) => parseMoneyToMinor(cleanedCells[c] ?? ''))
				.filter((v): v is number => v !== null);
			return vals.length > 0 ? vals.reduce((s, v) => s + v, 0) : null;
		};
		const splitGstAmt = sumMoneyCols(splitGstAmountCols);
		const genericGstAmt = sumMoneyCols(genericGstAmountCols);
		// Prefer split CGST+SGST+IGST amounts over generic GST/Tax Amt so overlapping columns never double-count.
		const parsedGstAmountMinor =
			splitGstAmt !== null && splitGstAmt > 0 ? splitGstAmt : genericGstAmt;

		const explicitTaxBps = taxCol >= 0 ? parseTaxRateToBps(cleanedCells[taxCol] ?? '') : 0;
		const cgstBps = cgstCols.reduce((s, c) => s + parseTaxRateToBps(cleanedCells[c] ?? ''), 0);
		const sgstBps = sgstCols.reduce((s, c) => s + parseTaxRateToBps(cleanedCells[c] ?? ''), 0);
		const igstBps = igstCols.reduce((s, c) => s + parseTaxRateToBps(cleanedCells[c] ?? ''), 0);
		const splitRateBps = cgstBps + sgstBps;
		// Prefer split CGST+SGST or IGST over generic GST % so overlapping columns never double-count.
		let taxRateBps = 0;
		if (splitRateBps > 0) {
			taxRateBps = Math.min(10_000, splitRateBps + igstBps);
		} else if (igstBps > 0) {
			taxRateBps = Math.min(10_000, igstBps);
		} else if (explicitTaxBps > 0) {
			taxRateBps = explicitTaxBps;
		} else if (
			parsedGstAmountMinor !== null &&
			parsedGstAmountMinor > 0 &&
			parsedTaxableMinor !== null &&
			parsedTaxableMinor > 0
		) {
			taxRateBps = Math.min(
				10_000,
				Math.round((parsedGstAmountMinor * 10_000) / parsedTaxableMinor)
			);
		}

		const reorderLevel = reorderCol >= 0 ? (parseIntClean(cleanedCells[reorderCol] ?? '') ?? 0) : 0;
		const parsedLineTotal = totalCol >= 0 ? parseMoneyToMinor(cleanedCells[totalCol] ?? '') : null;
		const basePriceForTotal = unitCostMinor > 0 ? unitCostMinor : sellPriceMinor;
		const computed = computePurchaseLineAmounts({
			unitCostMinor: basePriceForTotal,
			quantity: qty,
			discountBps,
			taxRateBps,
			gstMode
		});
		const taxableAmountMinor =
			gstMode === 'exclusive' && parsedTaxableMinor !== null
				? parsedTaxableMinor
				: computed.taxableAmountMinor;
		const purchaseGstMinor =
			gstMode === 'exclusive' &&
			parsedGstAmountMinor !== null &&
			(parsedTaxableMinor !== null || parsedGstAmountMinor > 0)
				? parsedGstAmountMinor
				: computed.purchaseGstMinor;
		// Compare closeness to pre-tax vs post-tax so low-value items with GST <= ₹1.00 aren't misclassified.
		const parsedIsPreTax =
			parsedLineTotal !== null &&
			gstMode === 'exclusive' &&
			purchaseGstMinor > 0 &&
			Math.abs(parsedLineTotal - taxableAmountMinor) <
				Math.abs(parsedLineTotal - (taxableAmountMinor + purchaseGstMinor));
		const lineTotalMinor =
			parsedLineTotal !== null && !parsedIsPreTax
				? parsedLineTotal
				: taxableAmountMinor + purchaseGstMinor;
		const landedUnitCostMinor = qty > 0 ? Math.round(lineTotalMinor / qty) : 0;

		const existing = skuMap.get(sku);
		let warning: string | null = null;
		if (!name) warning = 'Missing product name';
		else if (!existing && sellPriceMinor <= 0) warning = 'Confirm selling price before commit';

		const dbMatch: ExtractedImportRow['dbMatch'] = warning
			? 'review'
			: existing
				? 'matched'
				: 'new';

		extracted.push({
			id: `imp-${i + 1}`,
			rowNumber: headerRowIndex + i + 2,
			rawLine: cleanedCells.filter(Boolean).join(' · '),
			sku,
			name,
			category,
			unit,
			qty,
			unitCostMinor,
			sellPriceMinor,
			discountBps,
			taxRateBps,
			taxableAmountMinor,
			purchaseGstMinor,
			purchaseGstMode: gstMode,
			landedUnitCostMinor,
			reorderLevel,
			lineTotalMinor,
			dbMatch,
			matchedProductId: existing?.id ?? null,
			existingStock: existing?.stockOnHand ?? null,
			warning,
			skipped: false
		});
	}

	const computedQty = extracted.reduce((sum, r) => sum + r.qty, 0);
	const computedAmountMinor = extracted.reduce((sum, r) => sum + r.lineTotalMinor, 0);

	let totalCheck: TotalRowCheck = {
		rowNumber: 0,
		label: '',
		sheetQty: null,
		computedQty,
		qtyMatched: null,
		sheetAmountMinor: null,
		computedAmountMinor,
		amountDeltaMinor: null,
		status: 'not-found'
	};

	if (totalRowMeta && (totalRowMeta.qty !== null || totalRowMeta.amountMinor !== null)) {
		const qtyMatched =
			totalRowMeta.qty !== null ? totalRowMeta.qty === computedQty : null;
		const amountDeltaMinor =
			totalRowMeta.amountMinor !== null
				? totalRowMeta.amountMinor - computedAmountMinor
				: null;
		const amountOk = amountDeltaMinor === null || Math.abs(amountDeltaMinor) <= 100;
		const qtyOk = qtyMatched === null || qtyMatched;
		totalCheck = {
			rowNumber: totalRowMeta.rowNumber,
			label: totalRowMeta.label,
			sheetQty: totalRowMeta.qty,
			computedQty,
			qtyMatched,
			sheetAmountMinor: totalRowMeta.amountMinor,
			computedAmountMinor,
			amountDeltaMinor,
			status: qtyOk && amountOk ? 'verified' : 'mismatch'
		};
	}

	return {
		headers,
		columns,
		rows: extracted,
		totalCheck,
		cleanedRowCount,
		skippedBlankRows: matrix.length - nonEmpty.length,
		headerRowIndex,
		metadata,
		cleanupStats: {
			preambleRowsSkipped: headerRowIndex,
			blankRowsRemoved: matrix.length - nonEmpty.length,
			formulasSanitized,
			unitsNormalized,
			duplicateSkusMerged: 0,
			junkRowsRemoved
		}
	};
}

/** Deterministic integer minor-unit purchase GST breakdown for exclusive or inclusive bills. */
export function computePurchaseLineAmounts(params: {
	unitCostMinor: number;
	quantity: number;
	discountBps?: number;
	taxRateBps: number;
	gstMode: PurchaseGstMode;
}): PurchaseLineAmounts {
	const qty = Math.max(0, Math.trunc(params.quantity));
	const unitCostMinor = Math.max(0, Math.trunc(params.unitCostMinor));
	const discountBps = Math.max(0, Math.min(10_000, Math.trunc(params.discountBps ?? 0)));
	const taxRateBps = Math.max(0, Math.min(10_000, Math.trunc(params.taxRateBps)));
	if (qty === 0 || unitCostMinor === 0) {
		return { taxableAmountMinor: 0, purchaseGstMinor: 0, lineTotalMinor: 0, landedUnitCostMinor: 0 };
	}

	const gross = unitCostMinor * qty;
	const discount = discountBps > 0 ? Math.round((gross * discountBps) / 10_000) : 0;
	const net = gross - discount;

	if (params.gstMode === 'inclusive') {
		const lineTotalMinor = net;
		const taxableAmountMinor =
			taxRateBps > 0 ? Math.round((net * 10_000) / (10_000 + taxRateBps)) : net;
		const purchaseGstMinor = lineTotalMinor - taxableAmountMinor;
		const landedUnitCostMinor = Math.round(lineTotalMinor / qty);
		return { taxableAmountMinor, purchaseGstMinor, lineTotalMinor, landedUnitCostMinor };
	}

	const taxableAmountMinor = net;
	const purchaseGstMinor =
		taxRateBps > 0 ? Math.round((taxableAmountMinor * taxRateBps) / 10_000) : 0;
	const lineTotalMinor = taxableAmountMinor + purchaseGstMinor;
	const landedUnitCostMinor = Math.round(lineTotalMinor / qty);
	return { taxableAmountMinor, purchaseGstMinor, lineTotalMinor, landedUnitCostMinor };
}

/** Deterministic integer minor-unit line total calculation (gross - discount + tax). */
export function computeLineTotalMinor(
	unitPriceMinor: number,
	qty: number,
	discountBps = 0,
	taxRateBps = 0
): number {
	return computePurchaseLineAmounts({
		unitCostMinor: unitPriceMinor,
		quantity: qty,
		discountBps,
		taxRateBps,
		gstMode: 'exclusive'
	}).lineTotalMinor;
}

/**
 * Clean & deduplicate extracted import rows in one pass:
 * - Normalizes SKUs (ASCII uppercase), product names, categories, and units
 * - Drops skipped/empty rows
 * - Merges duplicate SKUs by summing quantities and line totals
 */
export function cleanupImportRows(rows: ExtractedImportRow[]): {
	rows: ExtractedImportRow[];
	mergedDuplicates: number;
	removedJunk: number;
	normalizedFields: number;
} {
	const bySku = new Map<string, ExtractedImportRow>();
	let mergedDuplicates = 0;
	let removedJunk = 0;
	let normalizedFields = 0;

	for (const row of rows) {
		if (row.skipped) continue;
		const sku = cleanCellText(row.sku).replace(/\s+/g, '-').toUpperCase();
		const name = cleanCellText(row.name).replace(/\s+/g, ' ').trim();
		const category = (cleanCellText(row.category).replace(/\s+/g, ' ').trim() || 'General');
		const unit = normalizeUnit(row.unit);

		if (!name && !sku) {
			removedJunk++;
			continue;
		}
		if (sku !== row.sku || name !== row.name || category !== row.category || unit !== row.unit) {
			normalizedFields++;
		}

		const existing = bySku.get(sku);
		if (existing) {
			mergedDuplicates++;
			const nextQty = existing.qty + row.qty;
			const nextTaxable = existing.taxableAmountMinor + row.taxableAmountMinor;
			const nextGst = existing.purchaseGstMinor + row.purchaseGstMinor;
			const nextTotal = existing.lineTotalMinor + row.lineTotalMinor;
			const sellPriceMinor = existing.sellPriceMinor > 0 ? existing.sellPriceMinor : row.sellPriceMinor;
			const unitCostMinor = existing.unitCostMinor > 0 ? existing.unitCostMinor : row.unitCostMinor;
			const landedUnitCostMinor = nextQty > 0 ? Math.round(nextTotal / nextQty) : 0;
			const warning = !existing.name ? 'Missing product name' : !existing.matchedProductId && sellPriceMinor <= 0 ? 'Confirm selling price before commit' : null;
			bySku.set(sku, {
				...existing,
				name: existing.name || name,
				qty: nextQty,
				unitCostMinor,
				sellPriceMinor,
				taxableAmountMinor: nextTaxable,
				purchaseGstMinor: nextGst,
				landedUnitCostMinor,
				lineTotalMinor: nextTotal,
				warning,
				dbMatch: warning ? 'review' : existing.matchedProductId ? 'matched' : 'new'
			});
		} else {
			const warning = !name
				? 'Missing product name'
				: !row.matchedProductId && row.sellPriceMinor <= 0
					? 'Confirm selling price before commit'
					: null;
			bySku.set(sku, {
				...row,
				sku,
				name,
				category,
				unit,
				warning,
				dbMatch: warning ? 'review' : row.matchedProductId ? 'matched' : 'new'
			});
		}
	}

	return {
		rows: [...bySku.values()],
		mergedDuplicates,
		removedJunk,
		normalizedFields
	};
}
