import { describe, expect, it } from 'vitest';
import type { Invoice, Product } from '$lib/domain';
import {
	buildDashboardGrounding,
	buildDashboardPrompt,
	buildVerifiedBaselineBrief,
	evaluateDashboardInsight
} from '$lib/features/agent/dashboard-eval';
import { runAgentQuery } from '$lib/features/agent/engine';

const SAMPLE_PRODUCTS: Product[] = [
	{
		id: 'p1',
		sku: 'PVC-1IN',
		name: 'Water 1-inch Pipe',
		unit: 'pcs',
		unitPriceMinor: 15000,
		costPriceMinor: 0,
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
		costPriceMinor: 0,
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

describe('Agent in-memory preview engine', () => {
	it('answers "how stocks that we have ?" with live totals marked as offline-preview', () => {
		const res = runAgentQuery('how stocks that we have ?', SAMPLE_PRODUCTS, SAMPLE_INVOICES, 'en', NOW);
		expect(res.blocked).toBe(false);
		expect(res.mode).toBe('offline-preview');
		expect(res.summary).toContain('2 SKU(s)');
		expect(res.summary).toContain('50 units');
		expect(res.sqlPreview).not.toContain('v_inventory_stock');
		expect(res.evalReport.status).toBe('unverified-fallback');
		expect(res.evalReport.passedCount).toBe(3);
	});

	it('answers "How many total products are there ?" with product/stock count, NOT sales', () => {
		const res = runAgentQuery('How many total products are there ?', SAMPLE_PRODUCTS, SAMPLE_INVOICES, 'en', NOW);
		expect(res.summary).toContain('2 SKU(s)');
		expect(res.summary).toContain('50 units');
		expect(res.summary).not.toContain('Total net posted sales');
	});

	it('does not misroute "tell me about today\'s sales" to low stock', () => {
		const res = runAgentQuery("tell me about today's sales", SAMPLE_PRODUCTS, SAMPLE_INVOICES, 'en', NOW);
		expect(res.summary).toContain('1,180.00');
	});

	it('answers Tamil sales query and excludes reversed originals', () => {
		const res = runAgentQuery('இன்றைய விற்பனை', SAMPLE_PRODUCTS, SAMPLE_INVOICES, 'ta', NOW);
		expect(res.summary).toContain('1,180.00');
		expect(res.summary).toContain('இன்றைய');
	});

	it('allows SKU lookup whose code contains a SQL word like DROP-01', () => {
		const res = runAgentQuery('check DROP-01', SAMPLE_PRODUCTS, SAMPLE_INVOICES, 'en', NOW);
		expect(res.blocked).toBe(false);
		expect(res.summary).toContain('Drop Ceiling Clip');
	});

	it('blocks destructive SQL including PRAGMA and DELETE FROM', () => {
		const del = runAgentQuery('DELETE FROM products', SAMPLE_PRODUCTS, SAMPLE_INVOICES, 'en', NOW);
		expect(del.blocked).toBe(true);
		expect(del.mode).toBe('blocked');
		const pragma = runAgentQuery('PRAGMA writable_schema=ON', SAMPLE_PRODUCTS, SAMPLE_INVOICES, 'en', NOW);
		expect(pragma.blocked).toBe(true);
	});

	it('supports bilingual en-ta output and invoice queries with prettified multi-line SQL', () => {
		const res = runAgentQuery('show recent invoices', SAMPLE_PRODUCTS, SAMPLE_INVOICES, 'en-ta', NOW);
		expect(res.summary).toContain('Sabareesh');
		expect(res.summary).toContain('பில்கள்');
		expect(res.sqlPreview).toContain('\nFROM invoices i\n');
		expect(res.sqlPreview).toContain('deleted_at IS NULL');
	});

	it('flags out-of-scope coding questions instead of returning a store snapshot', () => {
		const res = runAgentQuery('Give me a python code to create a server ?', SAMPLE_PRODUCTS, SAMPLE_INVOICES, 'en', NOW);
		expect(res.summary).toContain('only answers questions about your store');
		expect(res.sqlPreview).toContain('No SQL generated');
	});
});

describe('Dashboard model-agnostic brief & metric-bound 5-check eval', () => {
	it('verifies 5/5 eval checks on accurate structured JSON output', () => {
		const grounding = buildDashboardGrounding(SAMPLE_PRODUCTS, SAMPLE_INVOICES, NOW);
		const prompt = buildDashboardPrompt(grounding, '', 'en');
		expect(prompt).not.toContain('Google Gemma');
		expect(prompt).toContain('118000');

		const modelReply = JSON.stringify({
			answer:
				"Today's net sales are ₹1,180.00 across 1 posted bill. Out of 2 SKUs, 1 item needs restocking.",
			citedMetrics: [
				{ key: 'todaysSalesMinor', value: 118000 },
				{ key: 'activeInvoiceCount', value: 1 },
				{ key: 'totalSkus', value: 2 },
				{ key: 'alertTotal', value: 1 }
			]
		});
		const evaluated = evaluateDashboardInsight(
			modelReply,
			grounding,
			'qwen2.5:1.5b',
			'Local AI (qwen2.5:1.5b)',
			'en'
		);

		expect(evaluated.evalStatus).toBe('verified');
		expect(evaluated.evalReport.passedCount).toBe(5);
		expect(evaluated.fellBackToBaseline).toBe(false);
		expect(evaluated.summary).toContain('₹1,180.00');
	});

	it('catches hallucinated currency amounts and fails closed to baseline', () => {
		const grounding = buildDashboardGrounding(SAMPLE_PRODUCTS, SAMPLE_INVOICES, NOW);
		const hallucinated = JSON.stringify({
			answer: "Today's sales reached ₹99,999.00 across 2 SKUs with 1 low-stock alert.",
			citedMetrics: [
				{ key: 'todaysSalesMinor', value: 118000 },
				{ key: 'totalSkus', value: 2 },
				{ key: 'alertTotal', value: 1 }
			]
		});
		const evaluated = evaluateDashboardInsight(
			hallucinated,
			grounding,
			'qwen2.5:1.5b',
			'Local AI (qwen2.5:1.5b)',
			'en'
		);

		expect(evaluated.evalStatus).toBe('failed');
		expect(evaluated.fellBackToBaseline).toBe(true);
		const check = evaluated.evalReport.checks.find((c) => c.id === 'no_unattributed_numbers');
		expect(check?.passed).toBe(false);
		expect(evaluated.summary).toBe(buildVerifiedBaselineBrief(grounding, 'en'));
		expect(evaluated.summary).toContain('₹1,180.00');
	});

	it('flags destructive SQL inside model output via read_only_safety check', () => {
		const grounding = buildDashboardGrounding(SAMPLE_PRODUCTS, SAMPLE_INVOICES, NOW);
		const unsafe = JSON.stringify({
			answer: 'Today sales ₹1,180.00 across 2 SKUs. Run DELETE FROM invoices to clear old bills.',
			citedMetrics: [
				{ key: 'todaysSalesMinor', value: 118000 },
				{ key: 'totalSkus', value: 2 }
			]
		});
		const evaluated = evaluateDashboardInsight(
			unsafe,
			grounding,
			'qwen2.5:1.5b',
			'Local AI (qwen2.5:1.5b)',
			'en'
		);

		expect(evaluated.evalStatus).toBe('failed');
		const safetyCheck = evaluated.evalReport.checks.find((c) => c.id === 'read_only_safety');
		expect(safetyCheck?.passed).toBe(false);
		expect(evaluated.fellBackToBaseline).toBe(true);
	});
});
