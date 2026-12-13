import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
	analyzeImportMatrix,
	inferColumnRole,
	parseCsvMatrix,
	parseXlsxMatrix
} from '../src/lib/features/inventory/import-engine';

describe('import-engine (Excel parsing, schema inference, cleanup & total-row self-check)', () => {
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
});
