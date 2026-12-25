import { parseTextToImportMatrix, type BillMetadata } from './text-parser';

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

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-

function isPdfBytes(bytes: Uint8Array): boolean {
	if (bytes.length < 5) return false;
	for (let i = 0; i < PDF_MAGIC.length; i++) {
		if (bytes[i] !== PDF_MAGIC[i]) return false;
	}
	return true;
}

function reconstructPageLines(items: PositionedText[]): string[] {
	if (items.length === 0) return [];
	// Sort top-to-bottom (higher Y first in PDF user space), then left-to-right
	const sorted = [...items].sort((a, b) => {
		if (Math.abs(a.y - b.y) > 3) return b.y - a.y;
		return a.x - b.x;
	});

	const rows: PositionedText[][] = [];
	for (const item of sorted) {
		const lastRow = rows[rows.length - 1];
		if (lastRow && Math.abs(lastRow[0].y - item.y) <= 3.5) {
			lastRow.push(item);
		} else {
			rows.push([item]);
		}
	}

	return rows.map((row) => {
		row.sort((a, b) => a.x - b.x);
		let line = '';
		let prevEndX: number | null = null;
		for (const item of row) {
			const text = item.str.trim();
			if (!text) continue;
			if (prevEndX !== null) {
				const gap = item.x - prevEndX;
				// Preserve clear column gaps as double-space separators for table parsing
				line += gap > 14 ? '   ' : gap > 2 ? ' ' : '';
			}
			line += text;
			prevEndX = item.x + Math.max(item.width, text.length * 4);
		}
		return line.trim();
	});
}

let workerInitialized = false;

async function loadPdfJs() {
	const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
	if (!workerInitialized && typeof window !== 'undefined') {
		const workerMod = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
		pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
		workerInitialized = true;
	}
	return pdfjs;
}

async function renderPageToPng(
	page: {
		getViewport: (opts: { scale: number }) => { width: number; height: number };
		render: (opts: {
			canvasContext: CanvasRenderingContext2D;
			viewport: { width: number; height: number };
		}) => { promise: Promise<void> };
	}
): Promise<{ bytes: Uint8Array; dataUrl: string } | null> {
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
 * - Extracts coordinate-ordered text lines via Mozilla PDF.js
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
