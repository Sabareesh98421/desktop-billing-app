import { describe, expect, it } from 'vitest';
import type { TransportClient } from '$lib/adapters';
import type { Invoice, Product } from '$lib/domain';
import { AppError } from '$lib/errors';
import {
	buildBaselineDashboardBrief,
	buildDashboardGrounding,
	buildDashboardPrompt,
	evaluateDashboardInsight
} from '$lib/features/agent/dashboard-eval';
import { runExecutedSqlAgentQuery } from '$lib/features/agent/engine';
import { isAllowedLocalAiModel, resolveActiveLocalModel } from '$lib/features/settings/ai';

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
		id: 'inv-prev',
		displayNumber: 'INV-000',
		partyId: 'c2',
		partyName: 'Karthik',
		subtotalMinor: 50000,
		taxTotalMinor: 9000,
		grandTotalMinor: 59000,
		status: 'posted',
		reversalOfId: null,
		createdAt: '2026-12-10T09:00:00Z',
		lines: []
	}
];

describe('model-agnostic local AI discovery', () => {
	it('picks installed non-Gemma completion models and skips embedding models', () => {
		expect(
			resolveActiveLocalModel('', ['nomic-embed-text:latest', 'qwen2.5:1.5b', 'phi4-mini-reasoning:3.8b'])
		).toBe('qwen2.5:1.5b');
		expect(
			resolveActiveLocalModel('phi4-mini-reasoning:3.8b', ['qwen2.5:1.5b', 'phi4-mini-reasoning:3.8b'])
		).toBe('phi4-mini-reasoning:3.8b');
		expect(resolveActiveLocalModel('missing:1b', ['ministral-3:3b'])).toBe('ministral-3:3b');
		expect(resolveActiveLocalModel('', ['all-minilm:l6-v2', 'bge-small:latest'])).toBeNull();
		expect(resolveActiveLocalModel('', [])).toBeNull();
	});

	it('validates safe Ollama model names without restricting to Gemma', () => {
		for (const ok of [
			'qwen2.5:1.5b',
			'phi4-mini-reasoning:3.8b',
			'ministral-3:3b',
			'deepseek-r1:1.5b',
			'llama3.2:1b',
			'gemma3:1b'
		]) {
			expect(isAllowedLocalAiModel(ok)).toBe(true);
		}
		for (const bad of ['', 'foo; rm -rf /', '../evil', '-bad', 'a'.repeat(65)]) {
			expect(isAllowedLocalAiModel(bad)).toBe(false);
		}
	});
});

describe('non-tautological metric-bound dashboard evals', () => {
	it('marks static baseline fallback as unverified-fallback, never verified/PASS', () => {
		const grounding = buildDashboardGrounding(SAMPLE_PRODUCTS, SAMPLE_INVOICES, NOW);
		const fallback = buildBaselineDashboardBrief(grounding, 'en');
		expect(fallback.evalStatus).toBe('unverified-fallback');
		expect(fallback.evalReport.status).toBe('unverified-fallback');
		expect(fallback.engineLabel).toBe('Baseline Summary (AI Offline)');
		expect(fallback.fellBackToBaseline).toBe(true);

		const evaluated = evaluateDashboardInsight(
			fallback.summary,
			grounding,
			'baseline',
			'Baseline Summary (AI Offline)',
			'en'
		);
		expect(evaluated.evalStatus).toBe('unverified-fallback');
		expect(evaluated.evalReport.status).not.toBe('verified');
	});

	it('uses a model-agnostic JSON prompt with exact groundingMetrics keys', () => {
		const grounding = buildDashboardGrounding(SAMPLE_PRODUCTS, SAMPLE_INVOICES, NOW);
		const prompt = buildDashboardPrompt(grounding, 'Today sales summary', 'en');
		expect(prompt).not.toContain('Google Gemma');
		expect(prompt).toContain('citedMetrics');
		expect(prompt).toContain('todaysSalesMinor');
		expect(prompt).toContain('118000');
	});

	it('fails when model swaps netSalesMinor into todaysSalesMinor', () => {
		const grounding = buildDashboardGrounding(SAMPLE_PRODUCTS, SAMPLE_INVOICES, NOW);
		const swappedJson = JSON.stringify({
			answer: "Today's net sales are ₹1,770.00 across 2 SKUs with 1 reorder alert.",
			citedMetrics: [
				{ key: 'todaysSalesMinor', value: 177000 },
				{ key: 'totalSkus', value: 2 },
				{ key: 'alertTotal', value: 1 }
			]
		});
		const evaluated = evaluateDashboardInsight(
			swappedJson,
			grounding,
			'qwen2.5:1.5b',
			'Local AI (qwen2.5:1.5b)',
			'en'
		);
		expect(evaluated.evalStatus).toBe('failed');
		expect(evaluated.fellBackToBaseline).toBe(true);
		const metricCheck = evaluated.evalReport.checks.find((c) => c.id === 'metric_bound_accuracy');
		expect(metricCheck?.passed).toBe(false);
	});

	it('fails when answer cites an invented rupee amount or unverified count', () => {
		const grounding = buildDashboardGrounding(SAMPLE_PRODUCTS, SAMPLE_INVOICES, NOW);
		const inventedRupee = JSON.stringify({
			answer: "Today's sales are ₹9,999.00 across 2 SKUs.",
			citedMetrics: [
				{ key: 'todaysSalesMinor', value: 118000 },
				{ key: 'totalSkus', value: 2 }
			]
		});
		const res1 = evaluateDashboardInsight(
			inventedRupee,
			grounding,
			'qwen2.5:1.5b',
			'Local AI (qwen2.5:1.5b)',
			'en'
		);
		expect(res1.evalStatus).toBe('failed');
		expect(res1.evalReport.checks.find((c) => c.id === 'no_unattributed_numbers')?.passed).toBe(false);

		const inventedCount = JSON.stringify({
			answer: 'Inventory has 2 SKUs and 42 low-stock alerts.',
			citedMetrics: [
				{ key: 'totalSkus', value: 2 },
				{ key: 'alertTotal', value: 1 }
			]
		});
		const res2 = evaluateDashboardInsight(
			inventedCount,
			grounding,
			'qwen2.5:1.5b',
			'Local AI (qwen2.5:1.5b)',
			'en',
			'Which items are low on stock?'
		);
		expect(res2.evalStatus).toBe('failed');
		expect(res2.evalReport.checks.find((c) => c.id === 'no_unattributed_numbers')?.passed).toBe(false);
	});

	it('passes a focused inventory-only answer without requiring sales figures', () => {
		const grounding = buildDashboardGrounding(SAMPLE_PRODUCTS, SAMPLE_INVOICES, NOW);
		const inventoryOnly = JSON.stringify({
			answer: 'Out of 2 SKUs, 1 item needs restocking (1 low, 0 out of stock).',
			citedMetrics: [
				{ key: 'totalSkus', value: 2 },
				{ key: 'alertTotal', value: 1 },
				{ key: 'lowStockCount', value: 1 },
				{ key: 'outOfStockCount', value: 0 }
			]
		});
		const res = evaluateDashboardInsight(
			inventoryOnly,
			grounding,
			'phi4-mini-reasoning:3.8b',
			'Local AI (phi4-mini-reasoning:3.8b)',
			'en',
			'Which items are low on stock?'
		);
		expect(res.evalStatus).toBe('verified');
		expect(res.fellBackToBaseline).toBe(false);
		expect(res.evalReport.passedCount).toBe(5);
	});

	it('isolates currency context so today does not shadow all-time or 7-day sales', () => {
		const grounding = buildDashboardGrounding(SAMPLE_PRODUCTS, SAMPLE_INVOICES, NOW);
		const validMulti = JSON.stringify({
			answer: "Today's sales are ₹1,180.00 (all-time net ₹1,770.00).",
			citedMetrics: [
				{ key: 'todaysSalesMinor', value: 118000 },
				{ key: 'netSalesMinor', value: 177000 }
			]
		});
		const passRes = evaluateDashboardInsight(
			validMulti,
			grounding,
			'qwen2.5:1.5b',
			'Local AI (qwen2.5:1.5b)',
			'en',
			"Today's sales"
		);
		expect(passRes.evalStatus).toBe('verified');

		const shadowed7d = JSON.stringify({
			answer: "Today's sales are ₹1,180.00 and 7-day sales are ₹1,180.00.",
			citedMetrics: [
				{ key: 'todaysSalesMinor', value: 118000 },
				{ key: 'sevenDaySalesMinor', value: 177000 }
			]
		});
		const failRes = evaluateDashboardInsight(
			shadowed7d,
			grounding,
			'qwen2.5:1.5b',
			'Local AI (qwen2.5:1.5b)',
			'en',
			"Today's sales"
		);
		expect(failRes.evalStatus).toBe('failed');
		expect(failRes.evalReport.checks.find((c) => c.id === 'no_unattributed_numbers')?.passed).toBe(false);
	});
});

describe('runExecutedSqlAgentQuery (real read-only SQLite execution)', () => {
	it('executes run_readonly_agent_query and verifies summary against returned SQLite rows', async () => {
		const mockClient: TransportClient = {
			driver: 'tauri',
			async call<T>(command: string) {
				expect(command).toBe('run_readonly_agent_query');
				return {
					ok: true as const,
					data: {
						sql: 'SELECT COUNT(*) AS bill_count, COALESCE(SUM(grand_total_minor), 0) AS sales_minor FROM invoices LIMIT 100',
						columns: ['bill_count', 'sales_minor'],
						rows: [[1, 118000]],
						rowCount: 1,
						truncated: false
					} as T
				};
			}
		};

		const res = await runExecutedSqlAgentQuery("Today's total sales", {
			lang: 'en',
			client: mockClient
		});
		expect(res.mode).toBe('deterministic-sql');
		expect(res.evalReport.status).toBe('verified');
		expect(res.summary).toContain('₹1,180.00');
		expect(res.sqlRows).toEqual([[1, 118000]]);
	});

	it('returns offline-preview unverified-fallback when Tauri SQL command is unavailable', async () => {
		const offlineClient: TransportClient = {
			driver: 'tauri',
			async call() {
				return {
					ok: false as const,
					error: new AppError('TAURI_UNAVAILABLE', 'Desktop runtime not detected.', 503)
				};
			}
		};

		const res = await runExecutedSqlAgentQuery('Low stock SKUs', {
			lang: 'en',
			client: offlineClient
		});
		expect(res.mode).toBe('offline-preview');
		expect(res.evalReport.status).toBe('unverified-fallback');
	});

	it('surfaces UNAUTHORIZED and VALIDATION_ERROR directly instead of claiming disconnected', async () => {
		const authClient: TransportClient = {
			driver: 'tauri',
			async call() {
				return {
					ok: false as const,
					error: new AppError('UNAUTHORIZED', 'Sign in with your mobile number and OTP.', 401)
				};
			}
		};
		const authRes = await runExecutedSqlAgentQuery('Low stock SKUs', {
			lang: 'en',
			client: authClient
		});
		expect(authRes.mode).toBe('blocked');
		expect(authRes.evalReport.status).toBe('failed');
		expect(authRes.summary).toBe('Sign in with your mobile number and OTP.');
		expect(authRes.summary).not.toContain('disconnected');

		const valClient: TransportClient = {
			driver: 'tauri',
			async call() {
				return {
					ok: false as const,
					error: new AppError('VALIDATION_ERROR', "Column 'cost_price_minor' is restricted.", 400)
				};
			}
		};
		const valRes = await runExecutedSqlAgentQuery('Low stock SKUs', {
			lang: 'en',
			client: valClient
		});
		expect(valRes.mode).toBe('blocked');
		expect(valRes.summary).toBe("Column 'cost_price_minor' is restricted.");
	});

	it('plans a real parties + ledger_entries balance SQL query for dues/credit/Tamil prompts', async () => {
		const seenSql: string[] = [];
		const mockClient: TransportClient = {
			driver: 'tauri',
			async call<T>(command: string, args?: Record<string, unknown>) {
				expect(command).toBe('run_readonly_agent_query');
				const sql = String(args?.sql ?? '');
				seenSql.push(sql);
				return {
					ok: true as const,
					data: {
						sql,
						columns: [
							'party_count',
							'debtor_count',
							'receivable_minor',
							'creditor_count',
							'payable_minor'
						],
						rows: [[4, 2, 245000, 1, 75000]],
						rowCount: 1,
						truncated: false
					} as T
				};
			}
		};

		for (const q of ['Show customer dues', 'outstanding credit', 'list parties', 'கடன் நிலுவை']) {
			const res = await runExecutedSqlAgentQuery(q, { lang: 'en', client: mockClient });
			expect(res.mode).toBe('deterministic-sql');
			expect(res.evalReport.status).toBe('verified');
			expect(res.sqlPreview).toContain('FROM parties');
			expect(res.sqlPreview).toContain('FROM ledger_entries');
			expect(res.sqlPreview).toContain('running_balance_minor');
			expect(res.sqlPreview).toContain('opening_balance_minor');
			expect(res.sqlPreview).not.toContain('FROM invoices');
			expect(res.summary).toContain('₹2,450.00');
			expect(res.summary).toContain('₹750.00');
		}
		expect(seenSql).toHaveLength(4);
	});
});
