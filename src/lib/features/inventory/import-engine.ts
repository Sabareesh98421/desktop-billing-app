import type { Product } from '../../domain';

export type CanonicalColumn =
	| 'sku'
	| 'name'
	| 'category'
	| 'unit'
	| 'qty'
	| 'unitCost'
	| 'sellPrice'
	| 'taxRate'
	| 'reorderLevel'
	| 'lineTotal'
	| 'ignore';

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
	taxRateBps: number;
	reorderLevel: number;
	lineTotalMinor: number;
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

export function parseTaxRateToBps(raw: string): number {
	const cleaned = raw.replace(/[%\s]/g, '').trim();
	if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(cleaned)) return 1800;
	const num = Number(cleaned);
	if (!Number.isFinite(num) || num < 0 || num > 100) return 1800;
	return Math.round(num * 100);
}

/** Infer canonical inventory column from arbitrary user Excel/CSV header names. */
export function inferColumnRole(header: string): CanonicalColumn {
	const h = header.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
	if (/^(sku|code|item code|part code|part no|barcode|hsn|product code)$/.test(h) || h.includes('sku')) {
		return 'sku';
	}
	if (/^(name|product|product name|item|item name|description|particulars)$/.test(h) || h.includes('product') || h.includes('particular')) {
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
	if (h.includes('total') || h.includes('amount') || h.includes('value') || h.includes('net')) {
		return 'lineTotal';
	}
	if (h.includes('price') || h.includes('rate') || h.includes('mrp') || h.includes('sell')) {
		return 'sellPrice';
	}
	if (h.includes('tax') || h.includes('gst')) {
		return 'taxRate';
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

/** Parse RFC-4180 style CSV text into a 2D matrix of strings. */
export function parseCsvMatrix(text: string): string[][] {
	const rows: string[][] = [];
	let currentRow: string[] = [];
	let currentCell = '';
	let inQuotes = false;

	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (inQuotes) {
			if (ch === '"' && text[i + 1] === '"') {
				currentCell += '"';
				i++;
			} else if (ch === '"') {
				inQuotes = false;
			} else {
				currentCell += ch;
			}
		} else if (ch === '"') {
			inQuotes = true;
		} else if (ch === ',') {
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

/** Minimal zero-dependency XLSX (ZIP + XML) reader for Sheet 1. */
export async function parseXlsxMatrix(
	bytes: Uint8Array,
	inflateRaw?: (compressed: Uint8Array) => Promise<Uint8Array> | Uint8Array
): Promise<string[][]> {
	const files = await unzipEntries(bytes, inflateRaw);
	const sharedXml = files.get('xl/sharedStrings.xml');
	const sheetXml = files.get('xl/worksheets/sheet1.xml');
	if (!sheetXml) {
		throw new Error('Could not find worksheet sheet1.xml inside the Excel file.');
	}

	const sharedStrings = sharedXml ? parseSharedStrings(sharedXml) : [];
	return parseSheetXml(sheetXml, sharedStrings);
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

		if (name !== 'xl/sharedStrings.xml' && name !== 'xl/worksheets/sheet1.xml') continue;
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
					const t = body.match(/<t\b[^>]*>([\s\S]*?)<\/t>/);
					value = t ? decodeXmlEntities(t[1]) : '';
				} else {
					const v = body.match(/<v>([\s\S]*?)<\/v>/);
					if (v) {
						value =
							cellType === 's'
								? (sharedStrings[Number(v[1])] ?? '')
								: decodeXmlEntities(v[1]);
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
	customMapping?: Record<number, CanonicalColumn>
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
			skippedBlankRows: matrix.length
		};
	}

	const headers = nonEmpty[0].map((h) => cleanCellText(h));
	const dataRows = nonEmpty.slice(1);
	const columns: DetectedColumn[] = headers.map((header, index) => ({
		index,
		header,
		mappedTo: customMapping?.[index] ?? inferColumnRole(header),
		sampleValue: cleanCellText(dataRows[0]?.[index] ?? '')
	}));

	const colIndex = (role: CanonicalColumn) => columns.find((c) => c.mappedTo === role)?.index ?? -1;
	const skuCol = colIndex('sku');
	const nameCol = colIndex('name');
	const catCol = colIndex('category');
	const unitCol = colIndex('unit');
	const qtyCol = colIndex('qty');
	const costCol = colIndex('unitCost');
	const sellCol = colIndex('sellPrice');
	const taxCol = colIndex('taxRate');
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

	for (let i = 0; i < dataRows.length && extracted.length < 500; i++) {
		const rawRow = dataRows[i];
		const cleanedCells = rawRow.map(cleanCellText);
		const totalLabel = isTotalRowLabel(cleanedCells);
		if (totalLabel) {
			const sheetQty = qtyCol >= 0 ? parseIntClean(cleanedCells[qtyCol] ?? '') : null;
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
				rowNumber: i + 2,
				label: totalLabel,
				qty: sheetQty,
				amountMinor: sheetAmountMinor
			};
			continue;
		}

		const name = nameCol >= 0 ? (cleanedCells[nameCol] ?? '') : '';
		const rawSku = skuCol >= 0 ? (cleanedCells[skuCol] ?? '') : '';
		if (!name && !rawSku) continue;

		cleanedRowCount++;
		const sku = (rawSku || `SKU-${String(i + 1).padStart(4, '0')}`).toUpperCase();
		const category = catCol >= 0 ? cleanedCells[catCol] || 'General' : 'General';
		const unit = unitCol >= 0 ? cleanedCells[unitCol] || 'pcs' : 'pcs';
		const qty = qtyCol >= 0 ? (parseIntClean(cleanedCells[qtyCol] ?? '') ?? 0) : 0;
		const parsedCost = costCol >= 0 ? parseMoneyToMinor(cleanedCells[costCol] ?? '') : null;
		const parsedSell = sellCol >= 0 ? parseMoneyToMinor(cleanedCells[sellCol] ?? '') : null;
		const unitCostMinor = parsedCost ?? parsedSell ?? 0;
		const sellPriceMinor = parsedSell ?? parsedCost ?? 0;
		const taxRateBps = taxCol >= 0 ? parseTaxRateToBps(cleanedCells[taxCol] ?? '') : 1800;
		const reorderLevel = reorderCol >= 0 ? (parseIntClean(cleanedCells[reorderCol] ?? '') ?? 0) : 0;
		const parsedLineTotal = totalCol >= 0 ? parseMoneyToMinor(cleanedCells[totalCol] ?? '') : null;
		const basePriceForTotal = unitCostMinor > 0 ? unitCostMinor : sellPriceMinor;
		const lineTotalMinor = parsedLineTotal ?? basePriceForTotal * qty;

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
			rowNumber: i + 2,
			rawLine: cleanedCells.filter(Boolean).join(' · '),
			sku,
			name,
			category,
			unit,
			qty,
			unitCostMinor,
			sellPriceMinor,
			taxRateBps,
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
		skippedBlankRows: matrix.length - nonEmpty.length
	};
}
