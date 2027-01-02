import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	calculateGstBreakdown,
	calculateInvoiceTotals,
	defaultTaxSettings,
	loadPreviewTaxSettings,
	savePreviewTaxSettings,
	validateFormulaExpression,
	validateTaxSettings
} from '../src/lib/features/settings';

describe('GST Tax Settings & Formula Calculator', () => {
	it('computes exact intra-state SGST + CGST without floats (Tax Exclusive)', () => {
		const settings = defaultTaxSettings();
		const res = calculateGstBreakdown(100_000, 1_800, false, settings);
		expect(res).toEqual({
			taxableMinor: 100_000,
			sgstMinor: 9_000,
			cgstMinor: 9_000,
			igstMinor: 0,
			totalTaxMinor: 18_000,
			totalMinor: 118_000
		});
	});

	it('computes exact inter-state IGST and tax-inclusive reverse calculation', () => {
		const settings = { ...defaultTaxSettings(), pricingMode: 'inclusive' as const };
		const res = calculateGstBreakdown(118_000, 1_800, true, settings);
		expect(res).toEqual({
			taxableMinor: 100_000,
			sgstMinor: 0,
			cgstMinor: 0,
			igstMinor: 18_000,
			totalTaxMinor: 18_000,
			totalMinor: 118_000
		});
	});

	it('guarantees custom SGST/CGST split sums cleanly to total tax', () => {
		const settings = {
			...defaultTaxSettings(),
			splitMode: 'custom' as const,
			sgstShareBps: 6_000,
			cgstShareBps: 4_000
		};
		const res = calculateGstBreakdown(100_000, 1_800, false, settings);
		expect(res.sgstMinor).toBe(10_800);
		expect(res.cgstMinor).toBe(7_200);
		expect(res.sgstMinor + res.cgstMinor).toBe(res.totalTaxMinor);
	});

	it('validates safe formula syntax and rejects code injection or function calls', () => {
		expect(validateFormulaExpression('taxable_amount * (sgst_rate / 100)')).toBe(true);
		expect(validateFormulaExpression('alert(1)')).toBe(false);
		expect(validateFormulaExpression('taxable_amount(1)')).toBe(false);
		expect(validateFormulaExpression('(taxable_amount * sgst_rate')).toBe(false);
		expect(validateFormulaExpression('')).toBe(false);
	});

	it('handles Infinity/NaN safely and applies optional rupee rounding', () => {
		const rounded = { ...defaultTaxSettings(), roundToRupee: true };
		// ₹10.00 (1000) @ 5% = ₹10.50 (1050) -> rounds half-up to ₹11.00 (1100)
		expect(calculateGstBreakdown(1_000, 500, false, rounded).totalMinor).toBe(1_100);
		expect(calculateGstBreakdown(Infinity, 1_800, false, rounded).totalMinor).toBe(0);
	});

	it('defaults to whole-bill GST scope', () => {
		const defaults = defaultTaxSettings();
		expect(defaults.gstScope).toBe('whole-bill');

		const lines = [
			{ unitPriceMinor: 10_000, quantity: 1, taxRateBps: 500 },
			{ unitPriceMinor: 10_000, quantity: 1, taxRateBps: 1_200 }
		];
		const totals = calculateInvoiceTotals(lines, 'intra-state', defaults);
		expect(totals.taxable).toBe(20_000);
		expect(totals.sgst).toBe(1_800);
		expect(totals.cgst).toBe(1_800);
		expect(totals.total).toBe(23_600);
	});

	it('calculates per-product vs whole-bill GST accurately', () => {
		const lines = [
			{ unitPriceMinor: 10_000, quantity: 1, taxRateBps: 500 },
			{ unitPriceMinor: 10_000, quantity: 1, taxRateBps: 1_200 }
		];
		const perProd = calculateInvoiceTotals(lines, 'intra-state', {
			...defaultTaxSettings(),
			gstScope: 'per-product'
		});
		// 5% of 10000 = 500, 12% of 10000 = 1200 -> tax 1700, total 21700
		expect(perProd.taxable).toBe(20_000);
		expect(perProd.sgst + perProd.cgst).toBe(1_700);
		expect(perProd.total).toBe(21_700);

		const wholeBill = calculateInvoiceTotals(lines, 'intra-state', {
			...defaultTaxSettings(),
			gstScope: 'whole-bill'
		});
		// Default slab is 18% on whole bill 20000 -> tax 3600, total 23600
		expect(wholeBill.taxable).toBe(20_000);
		expect(wholeBill.sgst).toBe(1_800);
		expect(wholeBill.cgst).toBe(1_800);
		expect(wholeBill.total).toBe(23_600);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('persists and validates preview tax settings via validated storage fallback', () => {
		const store = new Map<string, string>();
		const mockWindow = {
			localStorage: {
				getItem: (key: string) => store.get(key) ?? null,
				setItem: (key: string, value: string) => {
					store.set(key, value);
				},
				removeItem: (key: string) => {
					store.delete(key);
				}
			}
		};
		vi.stubGlobal('window', mockWindow);

		const custom = { ...defaultTaxSettings(), gstScope: 'per-product' as const, companyName: 'Test Shop' };
		expect(savePreviewTaxSettings(custom)).toBe(true);
		expect(loadPreviewTaxSettings()).toEqual(custom);

		// Missing gstScope in legacy snapshot defaults cleanly to whole-bill
		const legacy: Record<string, unknown> = { ...custom };
		delete legacy.gstScope;
		expect(validateTaxSettings(legacy)?.gstScope).toBe('whole-bill');

		// Corrupt or invalid scope/formula falls back cleanly to defaultTaxSettings()
		store.set('desktop-billing:preview:tax-settings:v1', JSON.stringify({ ...custom, gstScope: 'invalid' }));
		expect(loadPreviewTaxSettings().gstScope).toBe('whole-bill');
		expect(savePreviewTaxSettings({ ...custom, sgstFormula: 'alert(1)' })).toBe(false);
		expect(validateTaxSettings({ ...custom, slabs: [] })).toBeNull();
	});
});
