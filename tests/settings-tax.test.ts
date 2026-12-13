import { describe, expect, it } from 'vitest';
import {
	calculateGstBreakdown,
	defaultTaxSettings,
	validateFormulaExpression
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
});
