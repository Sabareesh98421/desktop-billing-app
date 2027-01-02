import { tryAsync } from '../../errors';
import { cleanCellText, inferColumnRole } from './import-engine';
import {
	accumulateTaxSummaryLine,
	extractBillMetadataFromLines,
	finalizeTaxSummary,
	parseTextToImportMatrix,
	type BillMetadata,
	type BillTaxSummary
} from './text-parser';

export interface ParsedPdfResult {
	matrix: string[][];
	rawText: string;
	pageCount: number;
	usedOcr: boolean;
	previewDataUrl: string | null;
	metadata: BillMetadata;
	engineNote: string;
}

export interface PdfParseOptions {
	ocrImage?: (pngBytes: Uint8Array, pageLabel: string) => Promise<string>;
	maxPages?: number;
	maxOcrPages?: number;
}

interface PositionedText {
	str: string;
	x: number;
	y: number;
	width: number;
}

interface VisualBand {
	y: number;
	items: PositionedText[];
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const FOOTER_LABEL_RE =
	/^(?:gross\s+amount|total\s+discount|taxable\s+value|cgst|sgst|igst|utgst|total\s+tax|total\s+gst|grand\s+total|net\s+total|bill\s+total|sub\s*total|round\s*off|note\s*:)/i;
const GRAND_TOTAL_RE = /^(?:grand\s+total|net\s+total|bill\s+total|total\s*\(?inr\)?$)/i;

function isPdfBytes(bytes: Uint8Array): boolean {
	if (bytes.length < 5) return false;
	for (let i = 0; i < PDF_MAGIC.length; i++) {
		if (bytes[i] !== PDF_MAGIC[i]) return false;
	}
	return true;
}

function groupIntoBands(items: PositionedText[], tolerance = 3.5): VisualBand[] {
	if (items.length === 0) return [];
	const sorted = [...items].sort((a, b) => {
		if (Math.abs(a.y - b.y) > tolerance) return b.y - a.y;
		return a.x - b.x;
	});

	const bands: VisualBand[] = [];
	for (const item of sorted) {
		const last = bands[bands.length - 1];
		if (last && Math.abs(last.y - item.y) <= tolerance) {
			last.items.push(item);
		} else {
			bands.push({ y: item.y, items: [item] });
		}
	}
	for (const band of bands) {
		band.items.sort((a, b) => a.x - b.x);
	}
	return bands;
}

function bandToText(band: VisualBand): string {
	let line = '';
	let prevEndX: number | null = null;
	for (const item of band.items) {
		const text = item.str.trim();
		if (!text) continue;
		if (prevEndX !== null) {
			const gap = item.x - prevEndX;
			line += gap > 14 ? '   ' : gap > 2 ? ' ' : '';
		}
		line += text;
		prevEndX = item.x + Math.max(item.width, text.length * 4);
	}
	return line.trim();
}

function reconstructPageLines(items: PositionedText[]): string[] {
	return groupIntoBands(items).map(bandToText).filter(Boolean);
}

/**
 * Clean embedded product description metadata common in GST purchase bills:
 * e.g. "Wireless Optical Mouse Category: Electronics | Batch: B2026-01 | Exp: —"
 * returns { cleanName: "Wireless Optical Mouse", category: "Electronics" }.
 */
function splitDescriptionAndCategory(rawDesc: string): { cleanName: string; category: string } {
	const normalized = rawDesc.replace(/\s+/g, ' ').trim();
	const catMatch = normalized.match(/\bCategory\s*:\s*([^|]+?)(?:\s*\||$)/i);
	const category = catMatch ? catMatch[1].trim() : '';
	const cleanName = normalized
		.replace(/\s*\bCategory\s*:[\s\S]*$/i, '')
		.replace(/\s*\|\s*Batch\s*:[\s\S]*$/i, '')
		.replace(/\s*\|\s*Exp\s*:[\s\S]*$/i, '')
		.trim();
	return { cleanName: cleanName || normalized, category };
}

/**
 * Coordinate-aware table reconstruction for real multi-column PDF invoices with wrapped rows
 * (such as Tally / Zoho / GST Purchase Bills where product descriptions and Qty+Unit wrap vertically).
 */
function extractTableFromPositionedPages(pages: PositionedText[][]): {
	matrix: string[][];
	metadata: BillMetadata;
} | null {
	let headerCols: { label: string; x: number; endX: number; role: string }[] | null = null;
	let colBounds: { minX: number; maxX: number }[] = [];
	const preambleLeft: string[] = [];
	const preambleRight: string[] = [];
	const dataRows: string[][] = [];
	let grandTotalAmount = '';
	const taxSummary: BillTaxSummary = {};

	for (let pIdx = 0; pIdx < pages.length; pIdx++) {
		const bands = groupIntoBands(pages[pIdx]);
		if (bands.length === 0) continue;

		// Locate multi-cell table header band (at least 3 recognized columns drawn across a real table width)
		let headerBandIdx = -1;
		let bestScore = 0;
		for (let b = 0; b < Math.min(bands.length, 30); b++) {
			const band = bands[b];
			if (band.items.length < 3) continue;
			const firstItem = band.items[0];
			const lastItem = band.items[band.items.length - 1];
			const tableWidth = lastItem.x + lastItem.width - firstItem.x;
			if (tableWidth < 250) continue;
			const roles = new Set<string>();
			for (const item of band.items) {
				const r = inferColumnRole(cleanCellText(item.str));
				if (r !== 'ignore') roles.add(r);
			}
			const hasAnchor = roles.has('sku') || roles.has('name');
			const score = roles.size * 2 + (hasAnchor ? 1 : 0);
			if (roles.size >= 3 && score > bestScore) {
				bestScore = score;
				headerBandIdx = b;
			}
		}

		if (headerBandIdx >= 0 && !headerCols) {
			// Split two-column preamble above table header (left supplier block vs right invoice metadata)
			const allX = bands.slice(0, headerBandIdx).flatMap((b) => b.items.map((it) => it.x));
			const minX = allX.length > 0 ? Math.min(...allX) : 0;
			const maxX = allX.length > 0 ? Math.max(...allX) : 600;
			const splitX = minX + (maxX - minX) * 0.45;
			for (let b = 0; b < headerBandIdx; b++) {
				const leftItems = bands[b].items.filter((it) => it.x < splitX);
				const rightItems = bands[b].items.filter((it) => it.x >= splitX);
				if (leftItems.length > 0) preambleLeft.push(leftItems.map((i) => i.str.trim()).join(' '));
				if (rightItems.length > 0) preambleRight.push(rightItems.map((i) => i.str.trim()).join(' '));
			}

			headerCols = bands[headerBandIdx].items.map((it) => ({
				label: cleanCellText(it.str),
				x: it.x,
				endX: it.x + it.width,
				role: inferColumnRole(cleanCellText(it.str))
			}));
			colBounds = headerCols.map((col, idx) => {
				const prev = headerCols![idx - 1];
				const next = headerCols![idx + 1];
				const leftBound = prev ? (prev.endX + col.x) / 2 : 0;
				const rightBound = next ? (col.endX + next.x) / 2 : Number.POSITIVE_INFINITY;
				return { minX: leftBound, maxX: rightBound };
			});
		}

		if (!headerCols) continue;

		const startBand = headerBandIdx >= 0 ? headerBandIdx + 1 : 0;
		const skuIdx = headerCols.findIndex((c) => c.role === 'sku');
		const priceIdx = headerCols.findIndex((c) => c.role === 'sellPrice' || c.role === 'unitCost');
		const totalIdx = headerCols.findIndex((c) => c.role === 'lineTotal');
		const nameIdx = headerCols.findIndex((c) => c.role === 'name');

		const assignColumn = (item: PositionedText): number => {
			const center = item.x + item.width / 2;
			for (let c = 0; c < colBounds.length; c++) {
				if (center >= colBounds[c].minX && center < colBounds[c].maxX) return c;
			}
			// Fallback to nearest header start X
			let best = 0;
			let bestDist = Number.POSITIVE_INFINITY;
			for (let c = 0; c < headerCols!.length; c++) {
				const d = Math.abs(item.x - headerCols![c].x);
				if (d < bestDist) {
					bestDist = d;
					best = c;
				}
			}
			return best;
		};

		interface RowBand {
			y: number;
			cells: string[];
			isAnchor: boolean;
		}
		const tableBands: RowBand[] = [];
		let inFooter = false;

		for (let b = startBand; b < bands.length; b++) {
			const lineText = bandToText(bands[b]);
			if (!lineText) continue;

			if (FOOTER_LABEL_RE.test(lineText)) {
				inFooter = true;
			}

			if (inFooter) {
				if (GRAND_TOTAL_RE.test(lineText)) {
					const nums = lineText.match(/(?:₹|rs\.?)?\s*\d[\d,]*(?:\.\d{1,2})?/gi) ?? [];
					if (nums.length > 0) grandTotalAmount = nums[nums.length - 1].trim();
				} else {
					accumulateTaxSummaryLine(taxSummary, lineText);
				}
				continue;
			}

			const cells = new Array<string>(headerCols.length).fill('');
			for (const item of bands[b].items) {
				const cIdx = assignColumn(item);
				cells[cIdx] = cells[cIdx] ? `${cells[cIdx]} ${item.str.trim()}` : item.str.trim();
			}

			const hasSku = skuIdx >= 0 && cells[skuIdx].trim().length > 0;
			const hasPriceOrTotal =
				(priceIdx >= 0 && /\d/.test(cells[priceIdx])) ||
				(totalIdx >= 0 && /\d/.test(cells[totalIdx]));
			const isAnchor = hasSku || hasPriceOrTotal;
			tableBands.push({ y: bands[b].y, cells, isAnchor });
		}

		// Attach wrapped lines above/below each anchor row to their nearest anchor row
		const anchorIndices = tableBands
			.map((rb, idx) => (rb.isAnchor ? idx : -1))
			.filter((idx) => idx >= 0);
		if (anchorIndices.length === 0) continue;

		const grouped = new Map<number, { topY: number; colLines: string[][] }>();
		for (const aIdx of anchorIndices) {
			grouped.set(aIdx, {
				topY: tableBands[aIdx].y,
				colLines: headerCols.map(() => [])
			});
		}

		for (let i = 0; i < tableBands.length; i++) {
			const rb = tableBands[i];
			let targetAnchor = rb.isAnchor ? i : -1;
			if (targetAnchor < 0) {
				let bestDist = Number.POSITIVE_INFINITY;
				for (const aIdx of anchorIndices) {
					const dist = Math.abs(tableBands[aIdx].y - rb.y);
					if (dist < bestDist) {
						bestDist = dist;
						targetAnchor = aIdx;
					}
				}
				if (bestDist > 26) continue;
			}
			const bucket = grouped.get(targetAnchor);
			if (!bucket) continue;
			for (let c = 0; c < rb.cells.length; c++) {
				const val = rb.cells[c].trim();
				if (val) bucket.colLines[c].push(val);
			}
		}

		const hasCategoryCol = headerCols.some((c) => c.role === 'category');
		for (const aIdx of anchorIndices) {
			const bucket = grouped.get(aIdx);
			if (!bucket) continue;
			const rowCells = bucket.colLines.map((parts) => parts.join(' ').replace(/\s+/g, ' ').trim());
			if (nameIdx >= 0 && !hasCategoryCol) {
				const { cleanName, category } = splitDescriptionAndCategory(rowCells[nameIdx]);
				rowCells[nameIdx] = cleanName;
				rowCells.push(category || 'General');
			}
			dataRows.push(rowCells);
		}
	}

	if (!headerCols || dataRows.length === 0) return null;

	const hasCategoryCol = headerCols.some((c) => c.role === 'category');
	const outHeaders = headerCols.map((c) => c.label);
	if (!hasCategoryCol && headerCols.some((c) => c.role === 'name')) {
		outHeaders.push('Category');
	}

	const matrix: string[][] = [outHeaders, ...dataRows];
	if (grandTotalAmount) {
		const totalColIdx = headerCols.findIndex((c) => c.role === 'lineTotal');
		const totalRow = new Array<string>(outHeaders.length).fill('');
		totalRow[0] = 'Grand Total';
		totalRow[totalColIdx >= 0 ? totalColIdx : outHeaders.length - 1] = grandTotalAmount;
		matrix.push(totalRow);
	}

	const leftMeta = extractBillMetadataFromLines(preambleLeft);
	const rightMeta = extractBillMetadataFromLines(preambleRight);
	const finalizedTaxSummary = finalizeTaxSummary(taxSummary);
	const metadata: BillMetadata = {
		supplierName: leftMeta.supplierName || rightMeta.supplierName,
		billRef: rightMeta.billRef || leftMeta.billRef,
		billDate: rightMeta.billDate || leftMeta.billDate,
		...(finalizedTaxSummary ? { taxSummary: finalizedTaxSummary } : {})
	};

	return { matrix, metadata };
}

let workerInitialized = false;

async function loadPdfJs() {
	const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
	if (!workerInitialized && typeof window !== 'undefined') {
		const workerRes = await tryAsync(() => import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'));
		if (workerRes.ok && workerRes.data?.default) {
			pdfjs.GlobalWorkerOptions.workerSrc = workerRes.data.default;
		}
		workerInitialized = true;
	}
	return pdfjs;
}

async function renderPageToPng(page: {
	getViewport: (opts: { scale: number }) => { width: number; height: number };
	render: (opts: {
		canvasContext: CanvasRenderingContext2D;
		viewport: { width: number; height: number };
	}) => { promise: Promise<void> };
}): Promise<{ bytes: Uint8Array; dataUrl: string } | null> {
	if (typeof document === 'undefined') return null;
	const viewport = page.getViewport({ scale: 2.0 });
	const canvas = document.createElement('canvas');
	canvas.width = Math.min(2400, Math.ceil(viewport.width));
	canvas.height = Math.min(3400, Math.ceil(viewport.height));
	const ctx = canvas.getContext('2d');
	if (!ctx) return null;

	await page.render({ canvasContext: ctx, viewport }).promise;
	const dataUrl = canvas.toDataURL('image/png');
	const blob: Blob | null = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
	if (!blob) return null;
	const buf = await blob.arrayBuffer();
	return { bytes: new Uint8Array(buf), dataUrl };
}

/**
 * Parse a digital or scanned PDF offline:
 * - Reconstructs coordinate-aligned multi-line invoice tables via Mozilla PDF.js
 * - Falls back to line/receipt parsing for simple text PDFs
 * - Automatically falls back to rendering pages for native OCR if the PDF is image-only
 */
export async function parsePdfDocument(
	bytes: Uint8Array,
	options: PdfParseOptions = {}
): Promise<ParsedPdfResult> {
	if (!isPdfBytes(bytes)) {
		throw new Error('Invalid PDF file (missing %PDF- header).');
	}

	const maxPages = options.maxPages ?? 15;
	const maxOcrPages = options.maxOcrPages ?? 3;
	const pdfjs = await loadPdfJs();

	const loadingTask = pdfjs.getDocument({
		data: bytes.slice(),
		useSystemFonts: true,
		disableFontFace: true
	});

	const doc = await loadingTask.promise;
	try {
		const totalPages = Math.min(doc.numPages, maxPages);
		const allLines: string[] = [];
		const pageItemGroups: PositionedText[][] = [];

		for (let p = 1; p <= totalPages; p++) {
			const page = await doc.getPage(p);
			const content = await page.getTextContent();
			const items: PositionedText[] = [];
			for (const raw of content.items) {
				if (!('str' in raw) || typeof raw.str !== 'string') continue;
				const trimmed = raw.str.trim();
				if (!trimmed) continue;
				const tx = raw.transform;
				items.push({
					str: raw.str,
					x: Number(tx?.[4] ?? 0),
					y: Number(tx?.[5] ?? 0),
					width: Number(raw.width ?? 0)
				});
			}
			pageItemGroups.push(items);
			allLines.push(...reconstructPageLines(items));
		}

		let rawText = allLines.join('\n').trim();
		let usedOcr = false;
		let previewDataUrl: string | null = null;
		let engineNote = `PDF text (${totalPages} page${totalPages === 1 ? '' : 's'})`;

		// Scanned / image-only PDF fallback -> render to canvas PNG and OCR locally
		if (rawText.replace(/\s+/g, '').length < 20 && options.ocrImage) {
			const ocrChunks: string[] = [];
			const ocrPages = Math.min(doc.numPages, maxOcrPages);
			for (let p = 1; p <= ocrPages; p++) {
				const page = await doc.getPage(p);
				// eslint-disable-next-line @typescript-eslint/no-explicit-any
				const rendered = await renderPageToPng(page as any);
				if (!rendered) continue;
				if (!previewDataUrl) previewDataUrl = rendered.dataUrl;
				const text = await options.ocrImage(rendered.bytes, `page-${p}.png`);
				if (text.trim()) ocrChunks.push(text.trim());
			}
			if (ocrChunks.length > 0) {
				rawText = ocrChunks.join('\n');
				usedOcr = true;
				engineNote = `Scanned PDF via OCR (${ocrPages} page${ocrPages === 1 ? '' : 's'})`;
			}
		}

		const pageCount = doc.numPages;

		// Prefer coordinate-aware multi-column table parser for digital PDFs
		if (!usedOcr) {
			const tableExtracted = extractTableFromPositionedPages(pageItemGroups);
			if (tableExtracted && tableExtracted.matrix.length >= 2) {
				return {
					matrix: tableExtracted.matrix,
					rawText,
					pageCount,
					usedOcr,
					previewDataUrl,
					metadata: tableExtracted.metadata,
					engineNote
				};
			}
		}

		const parsed = parseTextToImportMatrix(rawText);
		return {
			matrix: parsed.matrix,
			rawText,
			pageCount,
			usedOcr,
			previewDataUrl,
			metadata: parsed.metadata,
			engineNote
		};
	} finally {
		await loadingTask.destroy().catch(() => {});
	}
}
