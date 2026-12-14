import { describe, expect, it } from 'vitest';
import type { Invoice, Product } from '$lib/domain';
import { runAgentQuery } from '$lib/features/agent/engine';

const SAMPLE_PRODUCTS: Product[] = [
	{
		id: 'p1',
		sku: 'PVC-1IN',
		name: 'Water 1-inch Pipe',
		unit: 'pcs',
		unitPriceMinor: 15000,
		taxRateBps: 1800,
		reorderLevel: 10,
		stockOnHand: 45
	},
	{
		id: 'p2',
		sku: 'DROP-01',
		name: 'Drop Ceiling Clip',
		unit: 'box',
		unitPriceMinor: 8000,
		taxRateBps: 1200,
		reorderLevel: 15,
		stockOnHand: 5
	}
];

const NOW = new Date('2026-12-13T12:00:00Z');
const SAMPLE_INVOICES: Invoice[] = [
	{
		id: 'inv-1',
		displayNumber: 'INV-001',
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
		id: 'inv-2',
		displayNumber: 'INV-002',
		partyId: 'c2',
		partyName: 'Walk-in',
		subtotalMinor: 50000,
		taxTotalMinor: 9000,
		grandTotalMinor: 59000,
		status: 'posted',
		reversalOfId: null,
		createdAt: '2026-12-13T09:00:00Z',
		lines: []
	},
	{
		id: 'inv-2-rev',
		displayNumber: 'REV-002',
		partyId: 'c2',
		partyName: 'Walk-in',
		subtotalMinor: -50000,
		taxTotalMinor: -9000,
		grandTotalMinor: -59000,
		status: 'posted',
		reversalOfId: 'inv-2',
		createdAt: '2026-12-13T09:30:00Z',
		lines: []
	}
];

describe('Agent query engine & internal self-eval', () => {
	it('answers "how stocks that we have ?" with live totals and passing self-eval', () => {
		const res = runAgentQuery('how stocks that we have ?', SAMPLE_PRODUCTS, SAMPLE_INVOICES, 'en', NOW);
		expect(res.blocked).toBe(false);
		expect(res.summary).toContain('2 SKU(s)');
		expect(res.summary).toContain('50 units');
		expect(res.sqlPreview).not.toContain('v_inventory_stock');
		expect(res.evalReport.status).toBe('pass');
		expect(res.evalReport.passedCount).toBe(3);
	});

	it('answers "How many total products are there ?" with product/stock count, NOT sales', () => {
		const res = runAgentQuery('How many total products are there ?', SAMPLE_PRODUCTS, SAMPLE_INVOICES, 'en', NOW);
		expect(res.summary).toContain('2 SKU(s)');
		expect(res.summary).toContain('50 units');
		expect(res.summary).not.toContain('Total net posted sales');
		expect(res.evalReport.status).toBe('pass');
	});

	it('does not misroute "tell me about today\'s sales" to low stock', () => {
		const res = runAgentQuery("tell me about today's sales", SAMPLE_PRODUCTS, SAMPLE_INVOICES, 'en', NOW);
		expect(res.summary).toContain('1,180.00');
		expect(res.evalReport.status).toBe('pass');
	});

	it('answers Tamil sales query and excludes reversed originals', () => {
		const res = runAgentQuery('இன்றைய விற்பனை', SAMPLE_PRODUCTS, SAMPLE_INVOICES, 'ta', NOW);
		expect(res.summary).toContain('1,180.00');
		expect(res.summary).toContain('இன்றைய');
		expect(res.evalReport.status).toBe('pass');
	});

	it('allows SKU lookup whose code contains a SQL word like DROP-01', () => {
		const res = runAgentQuery('check DROP-01', SAMPLE_PRODUCTS, SAMPLE_INVOICES, 'en', NOW);
		expect(res.blocked).toBe(false);
		expect(res.summary).toContain('Drop Ceiling Clip');
		expect(res.evalReport.status).toBe('pass');
	});

	it('blocks destructive SQL including PRAGMA and DELETE FROM', () => {
		const del = runAgentQuery('DELETE FROM products', SAMPLE_PRODUCTS, SAMPLE_INVOICES, 'en', NOW);
		expect(del.blocked).toBe(true);
		const pragma = runAgentQuery('PRAGMA writable_schema=ON', SAMPLE_PRODUCTS, SAMPLE_INVOICES, 'en', NOW);
		expect(pragma.blocked).toBe(true);
	});

	it('supports bilingual en-ta output and invoice queries with prettified multi-line SQL', () => {
		const res = runAgentQuery('show recent invoices', SAMPLE_PRODUCTS, SAMPLE_INVOICES, 'en-ta', NOW);
		expect(res.summary).toContain('Sabareesh');
		expect(res.summary).toContain('பில்கள்');
		expect(res.sqlPreview).toContain('\nFROM invoices i\n');
		expect(res.sqlPreview).toContain('deleted_at IS NULL');
		expect(res.evalReport.status).toBe('pass');
	});

	it('flags out-of-scope coding questions instead of returning a store snapshot', () => {
		const res = runAgentQuery('Give me a python code to create a server ?', SAMPLE_PRODUCTS, SAMPLE_INVOICES, 'en', NOW);
		expect(res.summary).toContain('only answers questions about your store');
		expect(res.sqlPreview).toContain('No SQL generated');
	});
});
