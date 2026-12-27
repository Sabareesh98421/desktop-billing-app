import { describe, expect, it } from 'vitest';
import type { Product } from '../src/lib/domain';
import {
	autoAssignUniqueCheatCodes,
	defaultCheatSheetConfig,
	searchProductsWithCheatSheet,
	setProductCheatEntry
} from '../src/lib/features/billing/cheat-sheet';
import { buildVisiblePageNumbers, paginateItems } from '../src/lib/components/pagination';

const sampleProducts: Product[] = [
	{
		id: 'p1',
		sku: 'WIRE-15',
		name: '1.5 Sqmm Copper Wire',
		unit: 'coil',
		unitPriceMinor: 145000,
		taxRateBps: 1800,
		reorderLevel: 5,
		stockOnHand: 20
	},
	{
		id: 'p2',
		sku: 'PIPE-25',
		name: 'UPVC Pipe 25mm',
		unit: 'length',
		unitPriceMinor: 24500,
		taxRateBps: 1800,
		reorderLevel: 10,
		stockOnHand: 40
	},
	{
		id: 'p3',
		sku: 'SW-6A',
		name: 'Modular Switch 6A',
		unit: 'pcs',
		unitPriceMinor: 4500,
		taxRateBps: 1800,
		reorderLevel: 25,
		stockOnHand: 100
	}
];

describe('Quick Product Cheat Sheet (#65)', () => {
	it('enforces unique normalized codes across all products and rejects duplicates', () => {
		let cfg = defaultCheatSheetConfig();
		const first = setProductCheatEntry(cfg, sampleProducts, 'p1', ' w1 ', 2, true);
		expect(first.ok).toBe(true);
		if (!first.ok) return;
		cfg = first.config;
		expect(cfg.entries['p1'].code).toBe('W1');
		expect(cfg.entries['p1'].quickQty).toBe(2);
		expect(cfg.entries['p1'].pinned).toBe(true);

		const dup = setProductCheatEntry(cfg, sampleProducts, 'p2', 'w1', 1, false);
		expect(dup.ok).toBe(false);
		if (!dup.ok) expect(dup.error).toContain('already assigned');

		const invalid = setProductCheatEntry(cfg, sampleProducts, 'p2', 'bad code!', 1, false);
		expect(invalid.ok).toBe(false);
	});

	it('auto-assigns unique sequential codes to unmapped products without touching existing ones', () => {
		let cfg = defaultCheatSheetConfig();
		const setRes = setProductCheatEntry(cfg, sampleProducts, 'p1', '1', 1, false);
		expect(setRes.ok).toBe(true);
		if (!setRes.ok) return;
		cfg = setRes.config;

		const auto = autoAssignUniqueCheatCodes(cfg, sampleProducts);
		expect(auto.assignedCount).toBe(2);
		expect(auto.config.entries['p1'].code).toBe('1');
		expect(auto.config.entries['p2'].code).toBe('2');
		expect(auto.config.entries['p3'].code).toBe('3');
	});

	it('ranks exact cheat-code matches #1 ahead of SKU and name matches', () => {
		let cfg = defaultCheatSheetConfig();
		const r1 = setProductCheatEntry(cfg, sampleProducts, 'p3', '15', 5, false);
		expect(r1.ok).toBe(true);
		if (!r1.ok) return;
		cfg = r1.config;

		// Query "15" matches p1's SKU "WIRE-15" AND p3's exact cheat code "15" — p3 MUST be #1!
		const results = searchProductsWithCheatSheet(sampleProducts, '15', cfg);
		expect(results[0].product.id).toBe('p3');
		expect(results[0].entry?.code).toBe('15');
	});
});

describe('Pagination utilities (#65)', () => {
	it('slices items cleanly and clamps out-of-range page numbers', () => {
		const data = Array.from({ length: 37 }, (_, i) => i + 1);
		const p2 = paginateItems(data, 2, 15);
		expect(p2.items).toEqual(Array.from({ length: 15 }, (_, i) => i + 16));
		expect(p2.totalPages).toBe(3);
		expect(p2.startIndex).toBe(16);
		expect(p2.endIndex).toBe(30);

		const clamped = paginateItems(data, 99, 15);
		expect(clamped.page).toBe(3);
		expect(clamped.items).toHaveLength(7);
	});

	it('builds compact page number tokens with ellipses for large datasets', () => {
		expect(buildVisiblePageNumbers(1, 5)).toEqual([1, 2, 3, 4, 5]);
		expect(buildVisiblePageNumbers(10, 20)).toEqual([1, 'ellipsis', 9, 10, 11, 'ellipsis', 20]);
	});
});
