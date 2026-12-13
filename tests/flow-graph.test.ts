import { describe, expect, it } from 'vitest';
import type { Invoice, Product } from '$lib/domain';
import { buildBillingFlowGraph, computeReportsSummary } from '$lib/features/reports/flow-graph';

const PRODUCTS: Product[] = [
	{
		id: 'p1',
		sku: 'PVC-1',
		name: '1-inch Pipe',
		unit: 'pcs',
		unitPriceMinor: 15000,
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
		status: 'posted',
		reversalOfId: 'i2',
		createdAt: '2026-12-13T10:10:00Z',
		lines: []
	}
];

describe('Svelte Flow Reports Graph Builder', () => {
	it('computes net totals excluding reversed originals', () => {
		const s = computeReportsSummary(PRODUCTS, INVOICES);
		expect(s.netInvoiceCount).toBe(1);
		expect(s.reversedCount).toBe(1);
		expect(s.grandSalesMinor).toBe(118000);
		expect(s.taxCollectedMinor).toBe(18000);
		expect(s.outCount).toBe(1);
		expect(s.topCustomerName).toBe('Sabareesh');
	});

	it('builds business-flow nodes and edges for Svelte Flow', () => {
		const { nodes, edges } = buildBillingFlowGraph('business-flow', PRODUCTS, INVOICES, 'en');
		expect(nodes).toHaveLength(6);
		expect(edges).toHaveLength(5);
		expect(nodes.find((n) => n.id === 'billing')?.data.value).toBe('₹1,180.00');
	});

	it('builds inventory-flow graph with top SKUs and Tamil labels', () => {
		const { nodes, edges } = buildBillingFlowGraph('inventory-flow', PRODUCTS, INVOICES, 'ta');
		expect(nodes).toHaveLength(3);
		expect(edges).toHaveLength(2);
		expect(nodes[0].data.title).toContain('சரக்கு');
	});
});
