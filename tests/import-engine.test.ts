import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
	analyzeImportMatrix,
	cleanupImportRows,
	inferColumnRole,
	parseCsvMatrix,
	parseSpreadsheetWorkbook,
	parseXlsxMatrix
} from '../src/lib/features/inventory/import-engine';
import { detectImageFormat } from '../src/lib/features/inventory/ocr-client';
import { parsePdfDocument } from '../src/lib/features/inventory/pdf-parser';
import { parseTextToImportMatrix } from '../src/lib/features/inventory/text-parser';

/** Builds a minimal valid single-page text PDF containing positioned invoice lines. */
function buildSampleInvoicePdf(lines: string[]): Uint8Array {
	const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
	const streamOps = [
		'BT',
		'/F1 11 Tf',
		...lines.map((line, i) => `1 0 0 1 40 ${760 - i * 18} Tm (${esc(line)}) Tj`),
		'ET'
	].join('\n');

	const objects = [
		'1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
		'2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
		'3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
		'4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
		`5 0 obj\n<< /Length ${streamOps.length} >>\nstream\n${streamOps}\nendstream\nendobj\n`
	];

	let pdf = '%PDF-1.4\n';
	const offsets: number[] = [0];
	for (const obj of objects) {
		offsets.push(pdf.length);
		pdf += obj;
	}
	const xrefPos = pdf.length;
	pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (let i = 1; i < offsets.length; i++) {
		pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
	}
	pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
	return new TextEncoder().encode(pdf);
}

describe('import-engine (Excel, PDF & image OCR parsing, schema inference & total-row self-check)', () => {
	it('parses the real openpyxl-generated asset/inventory-sample.xlsx without external deps', async () => {
		const bytes = new Uint8Array(readFileSync('asset/inventory-sample.xlsx'));
		const matrix = await parseXlsxMatrix(bytes, (buf) => new Uint8Array(inflateRawSync(buf)));
		expect(matrix.length).toBe(19); // 1 header + 18 products
		expect(matrix[0]).toEqual([
			'sku',
			'name',
			'unit',
			'unit_price',
			'tax_rate',
			'reorder_level',
			'opening_stock'
		]);

		const analysis = analyzeImportMatrix(matrix, []);
		expect(analysis.rows.length).toBe(18);
		expect(analysis.rows[0].sku).toBe('PLM-1001');
		expect(analysis.rows[0].name).toBe('Water 1-inch UPVC Pipe (10ft)');
		expect(analysis.rows[0].sellPriceMinor).toBe(24500);
		expect(analysis.rows[0].qty).toBe(60);
	});

	it('parses legacy HTML-table and SpreadsheetML .xls files and detects preamble headers', async () => {
		const htmlXls = `<html><body><table>
			<tr><td colspan="5">Sri Murugan Hardware</td></tr>
			<tr><td colspan="5">Invoice No: BILL-908 Date: 24-Dec-2026</td></tr>
			<tr><th>SKU</th><th>Particulars</th><th>Qty</th><th>Rate</th><th>Amount</th></tr>
			<tr><td>PLM-10</td><td>Brass Elbow</td><td>4</td><td>150</td><td>600</td></tr>
			<tr><td>Total</td><td></td><td>4</td><td></td><td>600</td></tr>
		</table></body></html>`;
		const htmlSheets = await parseSpreadsheetWorkbook(
			new TextEncoder().encode(htmlXls),
			'supplier-bill.xls'
		);
		expect(htmlSheets).toHaveLength(1);
		const htmlAnalysis = analyzeImportMatrix(htmlSheets[0].matrix, []);
		expect(htmlAnalysis.headerRowIndex).toBe(2);
		expect(htmlAnalysis.metadata.supplierName).toBe('Sri Murugan Hardware');
		expect(htmlAnalysis.metadata.billRef).toBe('BILL-908');
		expect(htmlAnalysis.metadata.billDate).toBe('24-Dec-2026');
		expect(htmlAnalysis.rows).toHaveLength(1);
		expect(htmlAnalysis.rows[0].sku).toBe('PLM-10');
		expect(htmlAnalysis.totalCheck.status).toBe('verified');

		const xmlXls = `<?xml version="1.0"?><Workbook><Worksheet ss:Name="Stock"><Table>
			<Row><Cell><Data>SKU</Data></Cell><Cell><Data>Product</Data></Cell><Cell><Data>Qty</Data></Cell><Cell><Data>Rate</Data></Cell></Row>
			<Row><Cell><Data>ELC-55</Data></Cell><Cell><Data>LED Bulb 9W</Data></Cell><Cell><Data>12</Data></Cell><Cell><Data>95</Data></Cell></Row>
		</Table></Worksheet></Workbook>`;
		const xmlSheets = await parseSpreadsheetWorkbook(
			new TextEncoder().encode(xmlXls),
			'stock.xls'
		);
		expect(xmlSheets[0].name).toBe('Stock');
		expect(analyzeImportMatrix(xmlSheets[0].matrix, []).rows[0].sellPriceMinor).toBe(9500);
	});

	it('parses real digital PDF invoices offline and verifies total row', async () => {
		const pdfBytes = buildSampleInvoicePdf([
			'Kaveri Electrical Distributors',
			'Invoice No: KED-2026-41   Date: 25/12/2026',
			'SKU   Particulars   Qty   Rate   Amount',
			'ELC-101   Copper Wire 90m   2   1500.00   3000.00',
			'ELC-202   Modular Switch 16A   10   85.00   850.00',
			'Grand Total   12   3850.00'
		]);

		const parsed = await parsePdfDocument(pdfBytes);
		expect(parsed.pageCount).toBe(1);
		expect(parsed.usedOcr).toBe(false);
		expect(parsed.metadata.supplierName).toBe('Kaveri Electrical Distributors');
		expect(parsed.metadata.billRef).toBe('KED-2026-41');
		expect(parsed.metadata.billDate).toBe('25/12/2026');

		const analysis = analyzeImportMatrix(parsed.matrix, []);
		expect(analysis.rows).toHaveLength(2);
		expect(analysis.rows[0].sku).toBe('ELC-101');
		expect(analysis.rows[0].sellPriceMinor).toBe(150_000);
		expect(analysis.rows[1].qty).toBe(10);
		expect(analysis.totalCheck.status).toBe('verified');
	});

	it('parses OCR text from bill photos (including unstructured lines) and validates image signatures', () => {
		const ocrText = [
			'ANNAI PIPES AND FITTINGS',
			'Bill No: APF-772  Date: 20-12-2026',
			'1. PLM-501 UPVC Pipe 1 Inch 5 pcs 240.00 1200.00',
			'2. Brass Tap Heavy 4 nos 350.00 1400.00',
			'Grand Total 9 2600.00'
		].join('\n');

		const parsed = parseTextToImportMatrix(ocrText);
		expect(parsed.metadata.supplierName).toBe('ANNAI PIPES AND FITTINGS');
		expect(parsed.metadata.billRef).toBe('APF-772');

		const analysis = analyzeImportMatrix(parsed.matrix, []);
		expect(analysis.rows).toHaveLength(2);
		expect(analysis.rows[0].sku).toBe('PLM-501');
		expect(analysis.rows[0].unit).toBe('pcs');
		expect(analysis.rows[0].qty).toBe(5);
		expect(analysis.rows[0].sellPriceMinor).toBe(24_000);
		expect(analysis.rows[1].name).toBe('Brass Tap Heavy');
		expect(analysis.rows[1].unit).toBe('nos');
		expect(analysis.totalCheck.status).toBe('verified');

		expect(detectImageFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('png');
		expect(detectImageFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
		expect(detectImageFormat(new TextEncoder().encode('%PDF-1.7'))).toBeNull();
	});

	it('infers arbitrary user column headers and cleans currency/formula injection', () => {
		expect(inferColumnRole('Part Code')).toBe('sku');
		expect(inferColumnRole('Particulars')).toBe('name');
		expect(inferColumnRole('Purchase Cost')).toBe('unitCost');
		expect(inferColumnRole('MRP / Rate')).toBe('sellPrice');
		expect(inferColumnRole('Opening Stock')).toBe('qty');

		const csv = [
			'Part Code,Particulars,Qty,Rate,Amount',
			'=ELC-10,"Copper Wire, 90m",2,"₹1,500.00","₹3,000.00"',
			'PLM-20,Brass Valve,3,"₹300.00","₹900.00"',
			'Grand Total,,5,,"₹3,900.00"'
		].join('\n');

		const analysis = analyzeImportMatrix(parseCsvMatrix(csv), []);
		expect(analysis.rows).toHaveLength(2);
		expect(analysis.rows[0].sku).toBe('ELC-10');
		expect(analysis.rows[0].name).toBe('Copper Wire, 90m');
		expect(analysis.totalCheck.status).toBe('verified');
		expect(analysis.totalCheck.computedQty).toBe(5);
		expect(analysis.totalCheck.computedAmountMinor).toBe(390_000);
		expect(analysis.totalCheck.amountDeltaMinor).toBe(0);
	});

	it('flags a mismatch when the sheet Total row disagrees with computed line sum', () => {
		const csv = [
			'SKU,Product,Qty,Rate,Total',
			'A-1,Item A,2,100,200',
			'A-2,Item B,3,100,300',
			'Total,,5,,650'
		].join('\n');

		const analysis = analyzeImportMatrix(parseCsvMatrix(csv), []);
		expect(analysis.totalCheck.status).toBe('mismatch');
		expect(analysis.totalCheck.computedAmountMinor).toBe(50_000);
		expect(analysis.totalCheck.sheetAmountMinor).toBe(65_000);
		expect(analysis.totalCheck.amountDeltaMinor).toBe(15_000);
	});

	it('parses and cleans real multi-sheet inventory_purchase_bill_sample.xlsx with empty cached formula cells (Issue #10)', async () => {
		const bytes = new Uint8Array(readFileSync('tests/fixtures/inventory_purchase_bill_sample.xlsx'));
		const sheets = await parseSpreadsheetWorkbook(
			bytes,
			'inventory_purchase_bill_sample.xlsx',
			(buf) => new Uint8Array(inflateRawSync(buf))
		);
		expect(sheets.length).toBe(2);
		expect(sheets[0].name).toBe('Purchase Bill Items');

		const analysis = analyzeImportMatrix(sheets[0].matrix, []);
		expect(analysis.metadata.supplierName).toBe('Apex Tech Distributors Pvt. Ltd.');
		expect(analysis.metadata.billRef).toBe('INV-PUR-2026-0042');
		expect(analysis.metadata.billDate).toBe('2026-12-25');
		expect(analysis.rows).toHaveLength(12);
		expect(analysis.rows[0].sku).toBe('ELC-1001');
		expect(analysis.rows[0].name).toBe('Wireless Optical Mouse');
		expect(analysis.rows[0].category).toBe('Electronics');
		expect(analysis.rows[0].qty).toBe(50);
		expect(analysis.rows[0].unit).toBe('pcs');
		expect(analysis.rows[0].sellPriceMinor).toBe(35_000);
		expect(analysis.rows[0].discountBps).toBe(500);
		expect(analysis.rows[0].taxRateBps).toBe(1800);
		expect(analysis.rows[0].lineTotalMinor).toBe(1_961_750); // 19,617.50 exact integer paise

		const totalQty = analysis.rows.reduce((s, r) => s + r.qty, 0);
		const grandTotal = analysis.rows.reduce((s, r) => s + r.lineTotalMinor, 0);
		expect(totalQty).toBe(482);
		expect(grandTotal).toBe(35_997_595); // ₹359,975.95 exact match with Bill Summary!

		// Verify deduplication & normalization via cleanupImportRows
		const dupRows = [
			analysis.rows[0],
			{ ...analysis.rows[0], id: 'dup-1', sku: ' elc-1001 ', unit: 'PCS', qty: 10, lineTotalMinor: 392_350 }
		];
		const cleaned = cleanupImportRows(dupRows);
		expect(cleaned.rows).toHaveLength(1);
		expect(cleaned.mergedDuplicates).toBe(1);
		expect(cleaned.rows[0].qty).toBe(60);
		expect(cleaned.rows[0].unit).toBe('pcs');
	});

	it('parses real multi-line wrapped Billing-test.pdf and verifies Grand Total ₹359,975.95 (Issue #12)', async () => {
		const pdfBytes = new Uint8Array(readFileSync('tests/fixtures/Billing-test.pdf'));
		const parsed = await parsePdfDocument(pdfBytes);

		expect(parsed.pageCount).toBe(1);
		expect(parsed.usedOcr).toBe(false);
		expect(parsed.metadata.supplierName).toBe('Apex Tech Distributors Pvt. Ltd.');
		expect(parsed.metadata.billRef).toBe('INV-PUR-2026-0042');
		expect(parsed.metadata.billDate).toBe('25-Dec-2026');

		const analysis = analyzeImportMatrix(parsed.matrix, []);
		expect(analysis.rows).toHaveLength(12);
		expect(analysis.rows[0].sku).toBe('ELC-1001');
		expect(analysis.rows[0].name).toBe('Wireless Optical Mouse');
		expect(analysis.rows[0].category).toBe('Electronics');
		expect(analysis.rows[0].qty).toBe(50);
		expect(analysis.rows[0].unit).toBe('pcs');
		expect(analysis.rows[0].sellPriceMinor).toBe(35_000);
		expect(analysis.rows[0].lineTotalMinor).toBe(1_961_750);

		const paperRow = analysis.rows.find((r) => r.sku === 'OFF-2001');
		expect(paperRow?.name).toBe('A4 Copier Paper 75 GSM (500 Sheets)');
		expect(paperRow?.category).toBe('Stationery');
		expect(paperRow?.qty).toBe(40);
		expect(paperRow?.unit).toBe('reams');
		expect(paperRow?.taxRateBps).toBe(1200);
		expect(paperRow?.lineTotalMinor).toBe(1_075_200);

		expect(analysis.totalCheck.status).toBe('verified');
		expect(analysis.totalCheck.computedAmountMinor).toBe(35_997_595);
		expect(analysis.totalCheck.sheetAmountMinor).toBe(35_997_595);
		expect(analysis.totalCheck.amountDeltaMinor).toBe(0);
	});
});
