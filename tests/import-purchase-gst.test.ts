import { describe, expect, it } from 'vitest';
import {
	analyzeImportMatrix,
	cleanupImportRows,
	computePurchaseLineAmounts,
	inferColumnRole,
	parseCsvMatrix,
	parseTaxRateToBps
} from '../src/lib/features/inventory/import-engine';
import { parsePdfDocument } from '../src/lib/features/inventory/pdf-parser';
import { parseTextToImportMatrix } from '../src/lib/features/inventory/text-parser';

function buildPositionedPdf(lines: Array<{ text: string; items?: Array<{ str: string; x: number }>; y: number }>): Uint8Array {
	const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
	const ops: string[] = ['BT', '/F1 10 Tf'];
	for (const line of lines) {
		if (line.items) {
			for (const item of line.items) {
				ops.push(`1 0 0 1 ${item.x} ${line.y} Tm (${esc(item.str)}) Tj`);
			}
		} else {
			ops.push(`1 0 0 1 40 ${line.y} Tm (${esc(line.text)}) Tj`);
		}
	}
	ops.push('ET');
	const streamOps = ops.join('\n');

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

describe('Purchase GST awareness in inventory import (Issue #63)', () => {
	it('infers split CGST/SGST/IGST, taxable value, and GST amount columns accurately', () => {
		expect(inferColumnRole('CGST %')).toBe('cgstRate');
		expect(inferColumnRole('CGST Rate')).toBe('cgstRate');
		expect(inferColumnRole('SGST %')).toBe('sgstRate');
		expect(inferColumnRole('SGST Rate')).toBe('sgstRate');
		expect(inferColumnRole('IGST %')).toBe('igstRate');
		expect(inferColumnRole('IGST Rate')).toBe('igstRate');
		expect(inferColumnRole('GST %')).toBe('taxRate');
		expect(inferColumnRole('Tax Rate')).toBe('taxRate');
		expect(inferColumnRole('Taxable Value')).toBe('taxableAmount');
		expect(inferColumnRole('Taxable Amt')).toBe('taxableAmount');
		expect(inferColumnRole('GST Amt')).toBe('gstAmount');
		expect(inferColumnRole('CGST Amt')).toBe('gstAmount');
		expect(inferColumnRole('SGST Amt')).toBe('gstAmount');
		expect(inferColumnRole('IGST Amt')).toBe('gstAmount');
		expect(inferColumnRole('CESS Rate')).toBe('ignore');
	});

	it('sums split CGST % + SGST % and computes exact purchase GST & line total', () => {
		const csv = [
			'SKU,Product,Qty,Purchase Rate,CGST %,SGST %',
			'ELC-10,MCB 32A,4,250,9,9',
			'ELC-20,LED Bulb,10,100,6,6'
		].join('\n');

		const analysis = analyzeImportMatrix(parseCsvMatrix(csv), []);
		expect(analysis.rows[0].taxRateBps).toBe(1800);
		expect(analysis.rows[0].taxableAmountMinor).toBe(100_000);
		expect(analysis.rows[0].purchaseGstMinor).toBe(18_000);
		expect(analysis.rows[0].lineTotalMinor).toBe(118_000);
		expect(analysis.rows[0].landedUnitCostMinor).toBe(29_500);
		expect(analysis.rows[0].purchaseGstMode).toBe('exclusive');

		expect(analysis.rows[1].taxRateBps).toBe(1200);
		expect(analysis.rows[1].purchaseGstMinor).toBe(12_000);
		expect(analysis.rows[1].lineTotalMinor).toBe(112_000);
	});

	it('derives taxRateBps from Taxable Value + split GST amounts when no % column exists and avoids double-counting', () => {
		const derivedCsv = [
			'SKU,Product,Qty,Cost,Taxable Value,CGST Amt,SGST Amt',
			'PLM-1,Brass Valve,2,500,1000,90,90'
		].join('\n');
		const derived = analyzeImportMatrix(parseCsvMatrix(derivedCsv), []);
		expect(derived.rows[0].taxRateBps).toBe(1800);
		expect(derived.rows[0].taxableAmountMinor).toBe(100_000);
		expect(derived.rows[0].purchaseGstMinor).toBe(18_000);
		expect(derived.rows[0].lineTotalMinor).toBe(118_000);

		const bothCsv = [
			'SKU,Product,Qty,Cost,GST %,CGST %,SGST %',
			'PLM-2,Copper Coil,1,1000,18,9,9'
		].join('\n');
		const both = analyzeImportMatrix(parseCsvMatrix(bothCsv), []);
		expect(both.rows[0].taxRateBps).toBe(1800);
		expect(both.rows[0].purchaseGstMinor).toBe(18_000);

		const bothAmtCsv = [
			'SKU,Product,Qty,Cost,Taxable Value,CGST Amt,SGST Amt,GST Amt',
			'PLM-3,Switch,1,1000,1000,90,90,180'
		].join('\n');
		const bothAmt = analyzeImportMatrix(parseCsvMatrix(bothAmtCsv), []);
		expect(bothAmt.rows[0].taxRateBps).toBe(1800);
		expect(bothAmt.rows[0].purchaseGstMinor).toBe(18_000);
		expect(bothAmt.rows[0].lineTotalMinor).toBe(118_000);
	});

	it('defaults missing or blank GST columns to 0% instead of silently assuming 18%', () => {
		expect(parseTaxRateToBps('')).toBe(0);
		expect(parseTaxRateToBps('N/A')).toBe(0);
		expect(parseTaxRateToBps('Nil')).toBe(0);

		const csv = ['SKU,Product,Qty,Cost', 'GEN-1,PVC Tape,5,20'].join('\n');
		const analysis = analyzeImportMatrix(parseCsvMatrix(csv), []);
		expect(analysis.rows[0].taxRateBps).toBe(0);
		expect(analysis.rows[0].taxableAmountMinor).toBe(10_000);
		expect(analysis.rows[0].purchaseGstMinor).toBe(0);
		expect(analysis.rows[0].lineTotalMinor).toBe(10_000);
	});

	it('includes GST in lineTotalMinor even when Line Total column is absent', () => {
		const csv = ['SKU,Product,Qty,Unit Cost,GST %', 'ELC-99,Copper Cable,2,500,18'].join('\n');
		const analysis = analyzeImportMatrix(parseCsvMatrix(csv), []);
		expect(analysis.rows[0].taxableAmountMinor).toBe(100_000);
		expect(analysis.rows[0].purchaseGstMinor).toBe(18_000);
		expect(analysis.rows[0].lineTotalMinor).toBe(118_000);
		expect(analysis.rows[0].landedUnitCostMinor).toBe(59_000);
	});

	it('computes exact integer paise math for exclusive and inclusive purchase GST', () => {
		const excl = computePurchaseLineAmounts({
			unitCostMinor: 35_000,
			quantity: 50,
			discountBps: 500,
			taxRateBps: 1800,
			gstMode: 'exclusive'
		});
		expect(excl).toEqual({
			taxableAmountMinor: 1_662_500,
			purchaseGstMinor: 299_250,
			lineTotalMinor: 1_961_750,
			landedUnitCostMinor: 39_235
		});

		const incl = computePurchaseLineAmounts({
			unitCostMinor: 11_800,
			quantity: 10,
			discountBps: 0,
			taxRateBps: 1800,
			gstMode: 'inclusive'
		});
		expect(incl).toEqual({
			taxableAmountMinor: 100_000,
			purchaseGstMinor: 18_000,
			lineTotalMinor: 118_000,
			landedUnitCostMinor: 11_800
		});

		const csv = ['SKU,Product,Qty,Cost,GST %', 'INC-1,Switch Box,10,118,18'].join('\n');
		const inclAnalysis = analyzeImportMatrix(parseCsvMatrix(csv), [], undefined, 'inclusive');
		expect(inclAnalysis.rows[0].purchaseGstMode).toBe('inclusive');
		expect(inclAnalysis.rows[0].taxableAmountMinor).toBe(100_000);
		expect(inclAnalysis.rows[0].purchaseGstMinor).toBe(18_000);
		expect(inclAnalysis.rows[0].lineTotalMinor).toBe(118_000);
	});

	it('verifies totalCheck on bills with pre-tax rows + GST + Grand Total', () => {
		const csv = [
			'SKU,Product,Qty,Cost,Taxable Value,CGST %,SGST %,Amount',
			'A-1,Wire Coil,2,500,1000,9,9,1000',
			'A-2,MCB Box,1,500,500,6,6,500',
			'Grand Total,,3,,,,,1740'
		].join('\n');
		const analysis = analyzeImportMatrix(parseCsvMatrix(csv), []);
		expect(analysis.totalCheck.status).toBe('verified');
		expect(analysis.totalCheck.computedAmountMinor).toBe(174_000);
		expect(analysis.totalCheck.sheetAmountMinor).toBe(174_000);
		expect(analysis.totalCheck.amountDeltaMinor).toBe(0);

		const lowValueCsv = [
			'SKU,Product,Qty,Cost,GST %,Amount',
			'LV-1,Washer,1,5.00,5,5.25',
			'LV-2,Screw,1,5.00,5,5.00',
			'Grand Total,,2,,,10.50'
		].join('\n');
		const lowValue = analyzeImportMatrix(parseCsvMatrix(lowValueCsv), []);
		expect(lowValue.rows[0].lineTotalMinor).toBe(525);
		expect(lowValue.rows[1].lineTotalMinor).toBe(525);
		expect(lowValue.totalCheck.status).toBe('verified');
	});

	it('captures inline GST % rates and metadata.taxSummary (summing slabs) in OCR/text parser', () => {
		const ocrText = [
			'SRI VELAVAN ELECTRICALS',
			'Bill No: SVE-112  Date: 29-12-2026',
			'1. ELC-501 Copper Wire 2 coil 1000.00 2000.00 18%',
			'2. Brass Switch 4 pcs 250.00 1000.00 12 %',
			'CGST @ 9% 180.00',
			'SGST @ 9% 180.00',
			'CGST @ 6% 60.00',
			'SGST @ 6% 60.00',
			'Grand Total 6 3480.00'
		].join('\n');

		const parsed = parseTextToImportMatrix(ocrText);
		expect(parsed.matrix[0]).toEqual(['SKU', 'Product', 'Unit', 'Qty', 'Rate', 'GST %', 'Amount']);
		expect(parsed.metadata.taxSummary).toEqual({
			cgstMinor: 24_000,
			sgstMinor: 24_000,
			totalTaxMinor: 48_000
		});
		const analysis = analyzeImportMatrix(parsed.matrix, []);
		expect(analysis.rows).toHaveLength(2);
		expect(analysis.rows[0].taxRateBps).toBe(1800);
		expect(analysis.rows[0].purchaseGstMinor).toBe(36_000);
		expect(analysis.rows[1].taxRateBps).toBe(1200);
		expect(analysis.rows[1].purchaseGstMinor).toBe(12_000);
		expect(analysis.totalCheck.status).toBe('verified');
	});

	it('captures PDF footer taxable value, CGST, SGST, IGST, and total tax metadata', async () => {
		const pdfBytes = buildPositionedPdf([
			{ text: 'Kaveri Hardware Pvt Ltd', y: 760 },
			{ text: 'Invoice No: KH-2027-01   Date: 02-01-2027', y: 740 },
			{
				text: '',
				y: 700,
				items: [
					{ str: 'SKU', x: 40 },
					{ str: 'Product', x: 110 },
					{ str: 'Qty', x: 260 },
					{ str: 'Rate', x: 320 },
					{ str: 'GST %', x: 390 },
					{ str: 'Line Total', x: 460 }
				]
			},
			{
				text: '',
				y: 678,
				items: [
					{ str: 'ELC-1', x: 40 },
					{ str: 'Copper Cable', x: 110 },
					{ str: '2', x: 260 },
					{ str: '500.00', x: 320 },
					{ str: '18', x: 390 },
					{ str: '1180.00', x: 460 }
				]
			},
			{ text: 'Taxable Value: 1000.00', y: 630 },
			{ text: 'CGST @ 9%: 60.00', y: 614 },
			{ text: 'SGST @ 9%: 60.00', y: 598 },
			{ text: 'CGST @ 6%: 30.00', y: 582 },
			{ text: 'SGST @ 6%: 30.00', y: 566 },
			{ text: 'Grand Total: 1180.00', y: 550 }
		]);

		const parsed = await parsePdfDocument(pdfBytes);
		expect(parsed.metadata.taxSummary).toEqual({
			taxableValueMinor: 100_000,
			cgstMinor: 9_000,
			sgstMinor: 9_000,
			totalTaxMinor: 18_000
		});
		const analysis = analyzeImportMatrix(parsed.matrix, []);
		expect(analysis.totalCheck.status).toBe('verified');
	});

	it('sums taxableAmountMinor and purchaseGstMinor when cleanupImportRows merges duplicate SKUs', () => {
		const csv = [
			'SKU,Product,Qty,Cost,GST %',
			'DUP-1,Switch,2,100,18',
			'dup-1,Switch,3,100,18'
		].join('\n');
		const analysis = analyzeImportMatrix(parseCsvMatrix(csv), []);
		const cleaned = cleanupImportRows(analysis.rows);
		expect(cleaned.rows).toHaveLength(1);
		expect(cleaned.rows[0].qty).toBe(5);
		expect(cleaned.rows[0].taxableAmountMinor).toBe(50_000);
		expect(cleaned.rows[0].purchaseGstMinor).toBe(9_000);
		expect(cleaned.rows[0].lineTotalMinor).toBe(59_000);
		expect(cleaned.rows[0].landedUnitCostMinor).toBe(11_800);
	});
});
