import { cleanCellText, inferColumnRole, parseMoneyToMinor } from './import-engine';

export interface BillMetadata {
	supplierName: string;
	billRef: string;
	billDate: string;
}

const DATE_PATTERN =
	/\b(\d{1,2}[\/\-.](?:\d{1,2}|[A-Za-z]{3,9})[\/\-.]\d{2,4}|\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2})\b/;
const BILL_REF_PATTERN =
	/(?:invoice|inv|bill|voucher|receipt|doc)\s*(?:no\.?|number|#|ref\.?)?\s*[:\-]?\s*([A-Za-z0-9][A-Za-z0-9\/\-_]{1,30})/i;
const SUPPLIER_LABEL_PATTERN =
	/(?:^|\s)(?:supplier|vendor|seller|party|from|billed\s+by)\s*(?:name)?\s*[:\-]\s*(.+?)(?=\s+(?:invoice|inv|bill|gstin|gst\s*no|date|payment|terms|currency|warehouse|phone|mob|address)\b|$)/i;
const TOTAL_LINE_PATTERN = /^(?:grand\s+total|net\s+total|bill\s+total|sub\s*total|total)\b/i;
const NOISE_LINE_PATTERN =
	/^(?:gstin|gst\s*no|supplier\s+gstin|supplier\s+details|invoice\s+metadata|purchase\s+bill|inventory\s+purchase\s+bill|sample\s+inventory|payment\s+terms|warehouse|currency|phone|ph|mob|mobile|tel|email|address|state|code|pan|bank|ifsc|a\/c|account|page\s+\d|tax\s+invoice|invoice|bill\s+of\s+supply|cash\s+memo|e\.?\s*&?\s*o\.?\s*e|terms|thank\s+you|authorized|signatory|cgst|sgst|igst|round\s*off|note\s*:)/i;

/** Extract supplier name, bill number, and date from structured spreadsheet preamble rows. */
export function extractBillMetadataFromMatrix(rows: string[][]): BillMetadata {
	let supplierName = '';
	let billRef = '';
	let billDate = '';

	for (const row of rows.slice(0, 12)) {
		for (let i = 0; i < row.length; i++) {
			const cell = cleanCellText(row[i] ?? '');
			if (!cell) continue;
			const nextVal = (() => {
				for (let j = i + 1; j < Math.min(row.length, i + 4); j++) {
					const v = cleanCellText(row[j] ?? '');
					if (v) return v;
				}
				return '';
			})();

			if (!supplierName && /^(?:supplier|vendor|seller|party)(?:\s+name)?\s*:?$/i.test(cell) && nextVal) {
				supplierName = nextVal;
			} else if (!billRef && /^(?:invoice|inv|bill|voucher|doc)\s*(?:no\.?|number|#|ref\.?)\s*:?$/i.test(cell) && nextVal) {
				billRef = nextVal;
			} else if (!billDate && /^(?:invoice|bill)?\s*date\s*:?$/i.test(cell) && nextVal) {
				const dm = nextVal.match(DATE_PATTERN);
				billDate = dm ? dm[1].trim() : nextVal;
			}
		}
	}

	const fallback = extractBillMetadataFromLines(
		rows.map((r) => r.map(cleanCellText).filter(Boolean).join(' '))
	);
	return {
		supplierName: supplierName || fallback.supplierName,
		billRef: billRef || fallback.billRef,
		billDate: billDate || fallback.billDate
	};
}

/** Extract supplier name, bill number, and date from top/preamble lines of a bill or sheet. */
export function extractBillMetadataFromLines(lines: string[]): BillMetadata {
	let supplierName = '';
	let billRef = '';
	let billDate = '';

	for (const rawLine of lines.slice(0, 18)) {
		const line = rawLine.replace(/\s+/g, ' ').trim();
		if (!line) continue;

		if (!supplierName) {
			const sm = line.match(SUPPLIER_LABEL_PATTERN);
			if (sm && sm[1].trim().length >= 2) {
				supplierName = cleanCellText(sm[1]);
			}
		}

		if (!billRef) {
			const m = line.match(BILL_REF_PATTERN);
			if (m && !/^(?:date|amount|total|qty|rate|no|metadata|details)$/i.test(m[1])) {
				billRef = m[1].trim();
			}
		}

		if (!billDate) {
			const m = line.match(DATE_PATTERN);
			if (m) billDate = m[1].trim();
		}

		if (
			!supplierName &&
			line.length >= 3 &&
			line.length <= 80 &&
			!NOISE_LINE_PATTERN.test(line) &&
			!BILL_REF_PATTERN.test(line) &&
			!DATE_PATTERN.test(line) &&
			!/^\d+[,.\s]/.test(line) &&
			/[A-Za-z]{3,}/.test(line) &&
			countRecognizedHeaders(splitVisualColumns(line)) < 2
		) {
			supplierName = cleanCellText(line);
		}
	}

	return { supplierName, billRef, billDate };
}

function splitVisualColumns(line: string): string[] {
	const trimmed = line.trim();
	if (!trimmed) return [];
	if (trimmed.includes('\t')) {
		return trimmed.split(/\t+/).map((c) => c.trim());
	}
	if ((trimmed.match(/\|/g)?.length ?? 0) >= 2) {
		return trimmed
			.replace(/^\||\|$/g, '')
			.split('|')
			.map((c) => c.trim());
	}
	return trimmed.split(/\s{2,}/).map((c) => c.trim());
}

function countRecognizedHeaders(cells: string[]): number {
	const roles = new Set<string>();
	for (const cell of cells) {
		const role = inferColumnRole(cleanCellText(cell));
		if (role !== 'ignore') roles.add(role);
	}
	return roles.size;
}

const KNOWN_UNITS = new Set([
	'pcs',
	'pc',
	'nos',
	'no',
	'box',
	'boxes',
	'kg',
	'kgs',
	'g',
	'gm',
	'ltr',
	'l',
	'ml',
	'm',
	'mtr',
	'ft',
	'set',
	'pair',
	'pkt',
	'pack',
	'roll',
	'bag',
	'btl',
	'tin',
	'doz',
	'unit',
	'units'
]);

const MONEY_TOKEN = /^(?:₹|rs\.?)?\s*\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})?$|^(?:₹|rs\.?)?\s*\d+(?:\.\d{1,2})?$/i;

interface ParsedFreeLine {
	sku: string;
	name: string;
	unit: string;
	qty: string;
	rate: string;
	amount: string;
}

function parseFreeformInvoiceLine(line: string): ParsedFreeLine | null {
	const cleaned = line.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
	if (!cleaned || NOISE_LINE_PATTERN.test(cleaned) || TOTAL_LINE_PATTERN.test(cleaned)) {
		return null;
	}

	// Strip optional leading serial number like "1.", "01)", "1 "
	const withoutSerial = cleaned.replace(/^\d{1,3}[.)]\s+/, '').trim();
	const tokens = withoutSerial.split(' ');
	if (tokens.length < 3) return null;

	// Scan trailing numeric/money tokens (rate, qty, amount, optional GST%)
	const numericTail: string[] = [];
	let unit = 'pcs';
	let idx = tokens.length - 1;
	while (idx >= 1 && numericTail.length < 4) {
		const tok = tokens[idx].replace(/,$/, '');
		if (/^%$/.test(tok) || /^\d{1,2}(?:\.\d+)?%$/.test(tok)) {
			// Skip inline tax percentage token when pulling qty/rate/amount
			idx--;
			continue;
		}
		if (KNOWN_UNITS.has(tok.toLowerCase()) && numericTail.length >= 1) {
			unit = tok.toLowerCase();
			idx--;
			continue;
		}
		if (MONEY_TOKEN.test(tok) && parseMoneyToMinor(tok) !== null) {
			numericTail.unshift(tok);
			idx--;
			continue;
		}
		break;
	}

	if (numericTail.length < 2) return null;

	const leftTokens = tokens.slice(0, idx + 1);
	if (leftTokens.length === 0) return null;

	// Check if last token of leftTokens is a unit (e.g. "UPVC Pipe 10 pcs 245 2450" already handled,
	// or "UPVC Pipe pcs 10 245 2450")
	if (leftTokens.length >= 2 && KNOWN_UNITS.has(leftTokens[leftTokens.length - 1].toLowerCase())) {
		unit = leftTokens.pop()!.toLowerCase();
	}

	// Optional SKU in first token (e.g. PLM-1001, SKU123, A-10)
	let sku = '';
	if (
		leftTokens.length >= 2 &&
		/^[A-Za-z]{1,6}[-_\/]?\d[A-Za-z0-9\-_\/]*$/.test(leftTokens[0])
	) {
		sku = leftTokens.shift()!;
	}

	const name = leftTokens.join(' ').trim();
	if (!name || !/[A-Za-z]/.test(name)) return null;

	let qty = '1';
	let rate = '';
	let amount = '';

	if (numericTail.length >= 3) {
		// Common pattern: Qty, Rate, Amount (or HSN, Qty, Rate, Amount)
		const tail = numericTail.slice(-3);
		const qVal = Number(tail[0].replace(/[₹,\s]|^rs\.?/gi, ''));
		const rVal = Number(tail[1].replace(/[₹,\s]|^rs\.?/gi, ''));
		const aVal = Number(tail[2].replace(/[₹,\s]|^rs\.?/gi, ''));
		if (Number.isInteger(qVal) && qVal > 0 && qVal <= 100_000) {
			qty = String(qVal);
			rate = tail[1];
			amount = tail[2];
		} else if (Number.isInteger(rVal) && rVal > 0 && Math.abs(rVal * qVal - aVal) <= Math.max(1, aVal * 0.25)) {
			qty = String(rVal);
			rate = tail[0];
			amount = tail[2];
		} else {
			qty = tail[0];
			rate = tail[1];
			amount = tail[2];
		}
	} else {
		// 2 numbers: either Qty + Amount, or Rate + Amount, or Qty + Rate
		const n0 = Number(numericTail[0].replace(/[₹,\s]|^rs\.?/gi, ''));
		const n1 = Number(numericTail[1].replace(/[₹,\s]|^rs\.?/gi, ''));
		if (Number.isInteger(n0) && n0 > 0 && n0 <= 10_000 && !numericTail[0].includes('.')) {
			qty = String(n0);
			rate = numericTail[1];
			amount = String(Math.round(n0 * n1 * 100) / 100);
		} else {
			qty = '1';
			rate = numericTail[0];
			amount = numericTail[1];
		}
	}

	return { sku, name, unit, qty, rate, amount };
}

function parseTotalRowFromText(line: string): string[] | null {
	const trimmed = line.trim();
	if (!TOTAL_LINE_PATTERN.test(trimmed)) return null;
	const nums = trimmed.match(/(?:₹|rs\.?)?\s*\d[\d,]*(?:\.\d{1,2})?/gi) ?? [];
	const lastNum = nums[nums.length - 1];
	if (!lastNum) return null;
	const amount = lastNum.trim();
	const firstNum = nums[0];
	const qty =
		nums.length >= 2 && firstNum && /^\d+$/.test(firstNum.replace(/,/g, '').trim())
			? firstNum.replace(/,/g, '').trim()
			: '';
	return ['', 'Grand Total', '', qty, '', amount];
}

/**
 * Convert raw OCR or PDF extracted text into a structured 2D matrix compatible with
 * `analyzeImportMatrix`, plus auto-extracted bill metadata.
 */
export function parseTextToImportMatrix(rawText: string): {
	matrix: string[][];
	metadata: BillMetadata;
} {
	const lines = rawText
		.replace(/\r\n?/g, '\n')
		.split('\n')
		.map((l) => l.trimEnd())
		.filter((l) => l.trim().length > 0);

	if (lines.length === 0) {
		return {
			matrix: [],
			metadata: { supplierName: '', billRef: '', billDate: '' }
		};
	}

	// Strategy 1: Look for an explicit visual table header line (tabs, pipes, or multi-space columns)
	let headerIdx = -1;
	let bestScore = 0;
	for (let i = 0; i < Math.min(lines.length, 25); i++) {
		const cols = splitVisualColumns(lines[i]);
		if (cols.length < 2) continue;
		const score = countRecognizedHeaders(cols);
		if (score >= 2 && score > bestScore) {
			bestScore = score;
			headerIdx = i;
		}
	}

	const preamble = headerIdx > 0 ? lines.slice(0, headerIdx) : lines.slice(0, 8);
	const metadata = extractBillMetadataFromLines(preamble);

	if (headerIdx >= 0) {
		const headerCols = splitVisualColumns(lines[headerIdx]);
		const tableRows: string[][] = [headerCols];
		for (let i = headerIdx + 1; i < lines.length; i++) {
			const line = lines[i];
			if (NOISE_LINE_PATTERN.test(line.trim()) && !TOTAL_LINE_PATTERN.test(line.trim())) {
				continue;
			}
			const cols = splitVisualColumns(line);
			if (cols.length >= 2) {
				tableRows.push(cols);
			} else if (TOTAL_LINE_PATTERN.test(line.trim())) {
				const nums = line.match(/(?:₹|rs\.?)?\s*\d[\d,]*(?:\.\d{1,2})?/gi) ?? [];
				if (nums.length > 0) {
					const row = new Array<string>(headerCols.length).fill('');
					row[0] = 'Total';
					row[headerCols.length - 1] = nums[nums.length - 1].trim();
					tableRows.push(row);
				}
			}
		}
		if (tableRows.length >= 2) {
			return { matrix: tableRows, metadata };
		}
	}

	// Strategy 2: Parse unstructured/single-spaced OCR or receipt lines
	const parsedRows: string[][] = [['SKU', 'Product', 'Unit', 'Qty', 'Rate', 'Amount']];
	let totalRow: string[] | null = null;

	for (const line of lines) {
		const maybeTotal = parseTotalRowFromText(line);
		if (maybeTotal) {
			totalRow = maybeTotal;
			continue;
		}
		const item = parseFreeformInvoiceLine(line);
		if (item) {
			parsedRows.push([item.sku, item.name, item.unit, item.qty, item.rate, item.amount]);
		}
	}

	if (totalRow && parsedRows.length > 1) {
		parsedRows.push(totalRow);
	}

	return {
		matrix: parsedRows.length > 1 ? parsedRows : [],
		metadata
	};
}
