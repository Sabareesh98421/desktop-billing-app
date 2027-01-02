import { describe, expect, it } from 'vitest';
import type { Product } from '../src/lib/domain';
import {
	filterProducts,
	formatMinorUnits,
	formatTaxRate,
	getStockStatus,
	parseProductDraft,
	parseStockAdjustmentDraft
} from '../src/lib/features/inventory';

const products: Product[] = [
	{
		id: 'product-1',
		sku: 'SKU-001',
		name: 'Surgical gloves',
		unit: 'box',
		unitPriceMinor: 12_500,
		costPriceMinor: 0,
		taxRateBps: 1_800,
		reorderLevel: 5,
		stockOnHand: 12
	},
	{
		id: 'product-2',
		sku: 'SKU-002',
		name: 'Adhesive bandages',
		unit: 'pack',
		unitPriceMinor: 5,
		costPriceMinor: 0,
		taxRateBps: 1_250,
		reorderLevel: 5,
		stockOnHand: 2
	},
	{
		id: 'product-3',
		sku: 'SKU-003',
		name: 'Cotton swabs',
		unit: 'box',
		unitPriceMinor: 10_000,
		costPriceMinor: 0,
		taxRateBps: 0,
		reorderLevel: 0,
		stockOnHand: 0
	}
];

describe('Inventory presentation', () => {
	it('formats minor units without converting money through floating point', () => {
		expect(formatMinorUnits(12_500)).toBe('125.00');
		expect(formatMinorUnits(5)).toBe('0.05');
		expect(formatMinorUnits(123_456_789)).toBe('1,234,567.89');
	});

	it('formats basis points as readable percentages', () => {
		expect(formatTaxRate(1_800)).toBe('18%');
		expect(formatTaxRate(1_250)).toBe('12.5%');
		expect(formatTaxRate(1_225)).toBe('12.25%');
	});

	it('derives Out, Low, and OK statuses from stock and reorder thresholds', () => {
		expect(getStockStatus(products[0])).toBe('OK');
		expect(getStockStatus(products[1])).toBe('Low');
		expect(getStockStatus(products[2])).toBe('Out');
	});

	it('filters by case-insensitive SKU or name and includes all attention states', () => {
		expect(filterProducts(products, 'GLOVES', false).map((product) => product.id)).toEqual([
			'product-1'
		]);
		expect(filterProducts(products, 'sku-003', false).map((product) => product.id)).toEqual([
			'product-3'
		]);
		expect(filterProducts(products, '', true).map((product) => product.id)).toEqual([
			'product-2',
			'product-3'
		]);
	});
});

describe('Inventory form parsing', () => {
	it('normalizes a valid product draft with ASCII-consistent SKU uppercase and exact integers', () => {
		const result = parseProductDraft({
			sku: ' sku-i001 ',
			name: ' Surgical gloves ',
			unit: ' box ',
			unitPrice: '125.05',
			taxRate: '18.25',
			reorderLevel: '5'
		});

		expect(result).toEqual({
			ok: true,
			value: {
				sku: 'SKU-I001',
				name: 'Surgical gloves',
				unit: 'box',
				unitPriceMinor: 12_505,
				costPriceMinor: 0,
				taxRateBps: 1_825,
				reorderLevel: 5
			}
		});
	});

	it('returns field-level product errors for missing, invalid, and overlong values', () => {
		const result = parseProductDraft({
			sku: 'x'.repeat(65),
			name: '',
			unit: 'x'.repeat(33),
			unitPrice: '12.345',
			taxRate: '100.01',
			reorderLevel: '-1'
		});

		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.errors).toEqual({
				sku: 'SKU cannot exceed 64 characters',
				name: 'Product name is required',
				unit: 'Unit cannot exceed 32 characters',
				unitPrice: 'Enter a valid price with up to 2 decimal places',
				taxRate: 'Tax rate must be between 0% and 100%',
				reorderLevel: 'Reorder level must be a non-negative whole number'
			});
		}
	});

	it('rejects numeric and arbitrary units and accepts Electrical & Plumbing units (Issue #25)', () => {
		for (const badUnit of ['20', '30', '10mm', '99.5', 'randomunit']) {
			const res = parseProductDraft({
				sku: 'ELC-10',
				name: 'Copper Wire',
				unit: badUnit,
				unitPrice: '100',
				taxRate: '18',
				reorderLevel: '5'
			});
			expect(res.ok, `unit "${badUnit}" should be rejected`).toBe(false);
			if (!res.ok) {
				expect(res.errors.unit).toContain('Electrical or Plumbing unit');
			}
		}

		for (const [input, expected] of [
			['BOX', 'box'],
			['MM', 'mm'],
			['cm', 'cm'],
			['coil', 'coil'],
			['mtr', 'm'],
			['ft', 'ft'],
			['ltr', 'ltr'],
			['in', 'in']
		]) {
			const res = parseProductDraft({
				sku: 'PLM-10',
				name: 'UPVC Pipe',
				unit: input,
				unitPrice: '100',
				taxRate: '18',
				reorderLevel: '5'
			});
			expect(res.ok, `unit "${input}" should be accepted`).toBe(true);
			if (res.ok) {
				expect(res.value.unit).toBe(expected);
			}
		}
	});

	it('builds signed stock adjustments from receipt and issue drafts', () => {
		expect(
			parseStockAdjustmentDraft('product-1', {
				direction: 'in',
				quantity: '12',
				reason: ' Opening stock '
			})
		).toEqual({
			ok: true,
			value: { productId: 'product-1', quantityDelta: 12, reason: 'Opening stock' }
		});
		expect(
			parseStockAdjustmentDraft('product-1', {
				direction: 'out',
				quantity: '10',
				reason: 'Manual issue'
			})
		).toEqual({
			ok: true,
			value: { productId: 'product-1', quantityDelta: -10, reason: 'Manual issue' }
		});
	});

	it('rejects invalid quantities and blank or overlong adjustment reasons', () => {
		const invalidQuantity = parseStockAdjustmentDraft('product-1', {
			direction: 'out',
			quantity: '1.5',
			reason: 'Manual issue'
		});
		expect(invalidQuantity).toEqual({
			ok: false,
			errors: { quantity: 'Quantity must be a positive whole number' }
		});

		const invalidReason = parseStockAdjustmentDraft('product-1', {
			direction: 'in',
			quantity: '1',
			reason: 'x'.repeat(501)
		});
		expect(invalidReason).toEqual({
			ok: false,
			errors: { reason: 'Reason cannot exceed 500 characters' }
		});
	});
});
