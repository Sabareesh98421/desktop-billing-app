import type { GstBreakdown, GstSlab, InvoiceTaxMode, NotificationSettings, TaxSettings } from '../../domain';
import { loadValidatedState, saveValidatedState } from '../../state/persist';

const PREVIEW_TAX_STORAGE_KEY = 'desktop-billing:preview:tax-settings:v1';
const MAX_RATE_BPS = 10_000;
const MAX_SLABS = 20;

export const INDIAN_STATES: readonly string[] = [
	'Andhra Pradesh (37)',
	'Assam (18)',
	'Bihar (10)',
	'Chhattisgarh (22)',
	'Delhi (07)',
	'Goa (30)',
	'Gujarat (24)',
	'Haryana (06)',
	'Himachal Pradesh (02)',
	'Jammu & Kashmir (01)',
	'Jharkhand (20)',
	'Karnataka (29)',
	'Kerala (32)',
	'Madhya Pradesh (23)',
	'Maharashtra (27)',
	'Odisha (21)',
	'Puducherry (34)',
	'Punjab (03)',
	'Rajasthan (08)',
	'Tamil Nadu (33)',
	'Telangana (36)',
	'Uttar Pradesh (09)',
	'Uttarakhand (05)',
	'West Bengal (19)'
];

export const FORMULA_VARIABLES: readonly string[] = [
	'taxable_amount',
	'unit_price',
	'qty',
	'discount',
	'sgst_rate',
	'cgst_rate'
];

const ALLOWED_VAR_SET = new Set<string>(FORMULA_VARIABLES);

export function defaultTaxSettings(): TaxSettings {
	return {
		companyName: 'SVP',
		phone: '',
		address: '',
		homeState: 'Tamil Nadu (33)',
		gstin: '',
		pricingMode: 'exclusive',
		gstScope: 'whole-bill',
		splitMode: 'equal',
		sgstShareBps: 5_000,
		cgstShareBps: 5_000,
		sgstFormula: 'taxable_amount * (sgst_rate / 100)',
		cgstFormula: 'taxable_amount * (cgst_rate / 100)',
		igstFormula: 'taxable_amount * ((sgst_rate + cgst_rate) / 100)',
		roundToRupee: false,
		slabs: [
			{
				id: 'exempt-0',
				name: 'Exempt (0%)',
				totalRateBps: 0,
				sgstRateBps: 0,
				cgstRateBps: 0,
				isDefault: false
			},
			{
				id: 'essential-5',
				name: 'Essential (5%)',
				totalRateBps: 500,
				sgstRateBps: 250,
				cgstRateBps: 250,
				isDefault: false
			},
			{
				id: 'standard-12',
				name: 'Standard (12%)',
				totalRateBps: 1_200,
				sgstRateBps: 600,
				cgstRateBps: 600,
				isDefault: false
			},
			{
				id: 'general-18',
				name: 'General (18%)',
				totalRateBps: 1_800,
				sgstRateBps: 900,
				cgstRateBps: 900,
				isDefault: true
			},
			{
				id: 'luxury-28',
				name: 'Luxury (28%)',
				totalRateBps: 2_800,
				sgstRateBps: 1_400,
				cgstRateBps: 1_400,
				isDefault: false
			}
		]
	};
}

function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
	return (numerator + denominator / 2n) / denominator;
}

function toSafeNonNegativeInt(value: number, max = Number.MAX_SAFE_INTEGER): number {
	if (!Number.isFinite(value)) return 0;
	const truncated = Math.trunc(value);
	if (truncated < 0) return 0;
	return Math.min(truncated, max);
}

/**
 * Exact BigInt GST calculator mirroring Rust `services::settings::calculate_gst_breakdown`.
 * Zero floating point; safe against NaN/Infinity; supports optional ₹1 rounding.
 */
export function calculateGstBreakdown(
	amountMinor: number,
	totalRateBps: number,
	isInterstate: boolean,
	settings: TaxSettings
): GstBreakdown {
	const safeAmount = toSafeNonNegativeInt(amountMinor);
	const safeRate = toSafeNonNegativeInt(totalRateBps, 10_000);
	const amount = BigInt(safeAmount);
	const rate = BigInt(safeRate);
	const denom = 10_000n;

	let taxable: bigint;
	let totalTax: bigint;
	if (settings.pricingMode === 'inclusive') {
		totalTax = divRoundHalfUp(amount * rate, denom + rate);
		taxable = amount - totalTax;
	} else {
		taxable = amount;
		totalTax = divRoundHalfUp(amount * rate, denom);
	}

	let sgst = 0n;
	let cgst = 0n;
	let igst = 0n;
	if (isInterstate) {
		igst = totalTax;
	} else {
		const sgstShare =
			settings.splitMode === 'equal'
				? 5_000n
				: BigInt(toSafeNonNegativeInt(settings.sgstShareBps, 10_000));
		sgst = divRoundHalfUp(totalTax * sgstShare, denom);
		cgst = totalTax - sgst;
	}

	const rawTotal = taxable + sgst + cgst + igst;
	const finalTotal = settings.roundToRupee ? divRoundHalfUp(rawTotal, 100n) * 100n : rawTotal;
	return {
		taxableMinor: Number(taxable),
		sgstMinor: Number(sgst),
		cgstMinor: Number(cgst),
		igstMinor: Number(igst),
		totalTaxMinor: Number(totalTax),
		totalMinor: Number(finalTotal)
	};
}

export function getDefaultSlabRateBps(settings: TaxSettings): number {
	const def = settings.slabs.find((s) => s.isDefault) ?? settings.slabs[0];
	return def ? def.totalRateBps : 1_800;
}

export function calculateInvoiceTotals(
	lines: Array<{ unitPriceMinor: number; quantity: number; taxRateBps: number }>,
	taxMode: InvoiceTaxMode,
	settings: TaxSettings
): { taxable: number; sgst: number; cgst: number; igst: number; total: number } {
	if (settings.gstScope === 'whole-bill') {
		const billBase = lines.reduce((sum, l) => sum + l.unitPriceMinor * l.quantity, 0);
		const billRate = taxMode === 'none' ? 0 : getDefaultSlabRateBps(settings);
		const g = calculateGstBreakdown(billBase, billRate, taxMode === 'inter-state', settings);
		return {
			taxable: g.taxableMinor,
			sgst: g.sgstMinor,
			cgst: g.cgstMinor,
			igst: g.igstMinor,
			total: g.totalMinor
		};
	}

	let taxable = 0;
	let sgst = 0;
	let cgst = 0;
	let igst = 0;
	let total = 0;
	for (const l of lines) {
		const rate = taxMode === 'none' ? 0 : l.taxRateBps;
		const g = calculateGstBreakdown(
			l.unitPriceMinor * l.quantity,
			rate,
			taxMode === 'inter-state',
			settings
		);
		taxable += g.taxableMinor;
		sgst += g.sgstMinor;
		cgst += g.cgstMinor;
		igst += g.igstMinor;
		total += g.totalMinor;
	}
	return { taxable, sgst, cgst, igst, total };
}

/**
 * Strict formula validator mirroring Rust `is_valid_formula_expression`:
 * allows only allowlisted GST variables, numbers, arithmetic operators, and balanced parentheses.
 * Rejects arbitrary identifiers and function calls (e.g., `alert(1)`).
 */
export function validateFormulaExpression(formula: string): boolean {
	const trimmed = formula.trim();
	if (!trimmed || trimmed.length > 200) return false;

	let depth = 0;
	let i = 0;
	while (i < trimmed.length) {
		const ch = trimmed[i];
		if (/[\s+\-*/.0-9]/.test(ch)) {
			i += 1;
			continue;
		}
		if (ch === '(') {
			depth += 1;
			i += 1;
			continue;
		}
		if (ch === ')') {
			depth -= 1;
			if (depth < 0) return false;
			i += 1;
			continue;
		}
		if (/[a-z_]/i.test(ch)) {
			const start = i;
			while (i < trimmed.length && /[a-z0-9_]/i.test(trimmed[i])) i += 1;
			const ident = trimmed.slice(start, i);
			if (!ALLOWED_VAR_SET.has(ident)) return false;
			let next = i;
			while (next < trimmed.length && /\s/.test(trimmed[next])) next += 1;
			if (trimmed[next] === '(') return false;
			continue;
		}
		return false;
	}

	return depth === 0;
}

export function validateTaxSettings(raw: unknown): TaxSettings | null {
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
	const r = raw as Record<string, unknown>;
	if (
		typeof r.companyName !== 'string' ||
		(r.phone !== undefined && (typeof r.phone !== 'string' || r.phone.length > 32)) ||
		(r.address !== undefined && (typeof r.address !== 'string' || r.address.length > 240)) ||
		typeof r.homeState !== 'string' ||
		typeof r.gstin !== 'string' ||
		(r.pricingMode !== 'exclusive' && r.pricingMode !== 'inclusive') ||
		(r.gstScope !== undefined && r.gstScope !== 'per-product' && r.gstScope !== 'whole-bill') ||
		(r.splitMode !== 'equal' && r.splitMode !== 'custom') ||
		typeof r.sgstShareBps !== 'number' ||
		typeof r.cgstShareBps !== 'number' ||
		!Number.isInteger(r.sgstShareBps) ||
		!Number.isInteger(r.cgstShareBps) ||
		r.sgstShareBps < 0 ||
		r.cgstShareBps < 0 ||
		r.sgstShareBps + r.cgstShareBps !== MAX_RATE_BPS ||
		typeof r.sgstFormula !== 'string' ||
		typeof r.cgstFormula !== 'string' ||
		typeof r.igstFormula !== 'string' ||
		!validateFormulaExpression(r.sgstFormula) ||
		!validateFormulaExpression(r.cgstFormula) ||
		!validateFormulaExpression(r.igstFormula) ||
		typeof r.roundToRupee !== 'boolean' ||
		!Array.isArray(r.slabs) ||
		r.slabs.length === 0 ||
		r.slabs.length > MAX_SLABS
	) {
		return null;
	}

	const seenIds = new Set<string>();
	const slabs: GstSlab[] = [];
	for (const item of r.slabs) {
		if (typeof item !== 'object' || item === null || Array.isArray(item)) return null;
		const s = item as Record<string, unknown>;
		if (
			typeof s.id !== 'string' ||
			!s.id.trim() ||
			s.id.length > 64 ||
			seenIds.has(s.id) ||
			typeof s.name !== 'string' ||
			!s.name.trim() ||
			s.name.length > 64 ||
			typeof s.totalRateBps !== 'number' ||
			typeof s.sgstRateBps !== 'number' ||
			typeof s.cgstRateBps !== 'number' ||
			!Number.isInteger(s.totalRateBps) ||
			!Number.isInteger(s.sgstRateBps) ||
			!Number.isInteger(s.cgstRateBps) ||
			s.totalRateBps < 0 ||
			s.totalRateBps > MAX_RATE_BPS ||
			s.sgstRateBps < 0 ||
			s.cgstRateBps < 0 ||
			s.sgstRateBps + s.cgstRateBps !== s.totalRateBps ||
			typeof s.isDefault !== 'boolean'
		) {
			return null;
		}
		seenIds.add(s.id);
		slabs.push({
			id: s.id,
			name: s.name,
			totalRateBps: s.totalRateBps,
			sgstRateBps: s.sgstRateBps,
			cgstRateBps: s.cgstRateBps,
			isDefault: s.isDefault
		});
	}

	return {
		companyName: r.companyName,
		phone: typeof r.phone === 'string' ? r.phone : '',
		address: typeof r.address === 'string' ? r.address : '',
		homeState: r.homeState,
		gstin: r.gstin,
		pricingMode: r.pricingMode,
		gstScope: r.gstScope ?? 'whole-bill',
		splitMode: r.splitMode,
		sgstShareBps: r.sgstShareBps,
		cgstShareBps: r.cgstShareBps,
		sgstFormula: r.sgstFormula,
		cgstFormula: r.cgstFormula,
		igstFormula: r.igstFormula,
		roundToRupee: r.roundToRupee,
		slabs
	};
}

export function loadPreviewTaxSettings(): TaxSettings {
	return loadValidatedState(PREVIEW_TAX_STORAGE_KEY, validateTaxSettings, defaultTaxSettings());
}

export function savePreviewTaxSettings(input: TaxSettings): boolean {
	if (!validateTaxSettings(input)) return false;
	return saveValidatedState(PREVIEW_TAX_STORAGE_KEY, input);
}

export function defaultNotificationSettings(): NotificationSettings {
	return {
		pushEnabled: true,
		alertOnLowStock: true,
		alertOnOutOfStock: true,
		dailySummary: false,
		emailEnabled: false,
		emailRecipient: '',
		smtpHost: '',
		smtpPort: 587,
		telegramEnabled: false,
		telegramChatId: ''
	};
}
