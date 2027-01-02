import { describe, expect, it } from 'vitest';
import type { Invoice, Product } from '$lib/domain';
import { computeReportsAnalytics } from '$lib/features/reports/analytics';

const NOW = new Date('2026-12-13T12:00:00Z');

const PRODUCTS: Product[] = [
	{
		id: 'p1',
		sku: 'PVC-1',
		name: '1-inch Pipe',
		unit: 'pcs',
		unitPriceMinor: 15000,
		costPriceMinor: 0,
		taxRateBps: 1800,
		reorderLevel: 10,
		stockOnHand: 20
	},
	{
		id: 'p2',
		sku: 'VALVE-2',
		name: 'Brass Valve',
		unit: 'pcs',
		unitPriceMinor: 50000,
		costPriceMinor: 0,
		taxRateBps: 1800,
		reorderLevel: 5,
		stockOnHand: 0
	}
];

const INVOICES: Invoice[] = [
	{
		id: 'i1',
		displayNumber: 'INV-1',
		partyId: 'c1',
		partyName: 'Sabareesh',
		subtotalMinor: 100000,
		taxTotalMinor: 18000,
		grandTotalMinor: 118000,
		status: 'posted',
		reversalOfId: null,
		createdAt: '2026-12-13T10:00:00Z',
		lines: []
	},
	{
		id: 'i2',
		displayNumber: 'INV-2',
		partyId: 'c2',
		partyName: 'Walk-in',
		subtotalMinor: 50000,
		taxTotalMinor: 9000,
		grandTotalMinor: 59000,
		status: 'posted',
		reversalOfId: null,
		createdAt: '2026-12-13T10:05:00Z',
		lines: []
	},
	{
		id: 'i2-rev',
		displayNumber: 'REV-2',
		partyId: 'c2',
		partyName: 'Walk-in',
		subtotalMinor: -50000,
		taxTotalMinor: -9000,
		grandTotalMinor: -59000,
		status: 'reversed',
		reversalOfId: 'i2',
		createdAt: '2026-12-13T10:10:00Z',
		lines: []
	}
];

describe('Reports Metric & Chart Analytics', () => {
	it('computes 7-day net sales buckets excluding reversed originals', () => {
		const a = computeReportsAnalytics(PRODUCTS, INVOICES, NOW);
		expect(a.netInvoiceCount).toBe(1);
		expect(a.reversedCount).toBe(1);
		expect(a.grandSalesMinor).toBe(118000);
		expect(a.taxCollectedMinor).toBe(18000);
		expect(a.dailySales).toHaveLength(7);
		expect(a.dailySales[6].grandTotalMinor).toBe(118000);
		expect(a.dailySales[6].heightPct).toBe(100);
	});

	it('ranks top SKUs by stock value with accurate status counts', () => {
		const a = computeReportsAnalytics(PRODUCTS, INVOICES, NOW);
		expect(a.okCount).toBe(1);
		expect(a.outCount).toBe(1);
		expect(a.topSkus[0].sku).toBe('PVC-1');
		expect(a.topSkus[0].stockValueMinor).toBe(300000);
		expect(a.topSkus[0].widthPct).toBe(100);
	});

	it('excludes soft-deleted (deletedAt != null) products and invoices from analytics', () => {
		const withDeletedProducts = [
			...PRODUCTS,
			{ ...PRODUCTS[0], id: 'p-del', sku: 'DEL-1', stockOnHand: 99, deletedAt: '2026-12-14T10:00:00Z' }
		];
		const withDeletedInvoices = [
			...INVOICES,
			{ ...INVOICES[0], id: 'i-del', grandTotalMinor: 999900, deletedAt: '2026-12-14T10:00:00Z' }
		];
		const a = computeReportsAnalytics(withDeletedProducts, withDeletedInvoices, NOW);
		expect(a.totalSkus).toBe(2);
		expect(a.grandSalesMinor).toBe(118000);
	});
});
