import type {
	Invoice,
	InvoiceLine,
	InvoiceTaxMode,
	MinorUnits,
	Product,
	TaxSettings
} from '../../domain';
import { trySync } from '../../errors';
import { calculateGstBreakdown, calculateInvoiceTotals } from '../settings/tax';
import type { BillDraft } from './hold-bills';

const ESTIMATIONS_STORAGE_KEY = 'desktop-billing:estimations:v1';
const MAX_ESTIMATIONS = 50;

export interface EstimationBill {
	id: string;
	estimateNumber: string;
	customerName: string;
	customerPhone: string;
	taxMode: InvoiceTaxMode;
	lines: InvoiceLine[];
	subtotalMinor: MinorUnits;
	taxTotalMinor: MinorUnits;
	grandTotalMinor: MinorUnits;
	validDays: number;
	createdAt: string;
}

export interface CreateEstimationInput {
	customerName: string;
	customerPhone: string;
	taxMode: InvoiceTaxMode;
	items: Array<{ product: Product; quantity: number }>;
	taxSettings: TaxSettings;
	existing?: EstimationBill[];
	validDays?: number;
	now?: Date;
}

export function nextEstimationNumber(existing: EstimationBill[], now = new Date()): string {
	const yyyy = now.getFullYear();
	const mm = String(now.getMonth() + 1).padStart(2, '0');
	const prefix = `EST-${yyyy}${mm}-`;
	let maxSeq = 0;
	for (const est of existing) {
		if (!est.estimateNumber.startsWith(prefix)) continue;
		const parsed = Number.parseInt(est.estimateNumber.slice(prefix.length), 10);
		if (Number.isSafeInteger(parsed) && parsed > maxSeq) {
			maxSeq = parsed;
		}
	}
	return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
}

/**
 * Create a non-posting Estimation Bill / Quotation.
 * Computes exact integer minor-unit totals and never touches stock or ledger.
 */
export function buildEstimationBill(input: CreateEstimationInput): EstimationBill {
	const now = input.now ?? new Date();
	const validDays =
		typeof input.validDays === 'number' && Number.isSafeInteger(input.validDays) && input.validDays > 0
			? input.validDays
			: 7;
	const estimateNumber = nextEstimationNumber(input.existing ?? [], now);

	const totals = calculateInvoiceTotals(
		input.items.map((item) => ({
			unitPriceMinor: item.product.unitPriceMinor,
			quantity: item.quantity,
			taxRateBps: item.product.taxRateBps
		})),
		input.taxMode,
		input.taxSettings
	);

	const lines: InvoiceLine[] = input.items.map((item, idx) => {
		const effectiveRate = input.taxMode === 'none' ? 0 : item.product.taxRateBps;
		const lineBase = item.product.unitPriceMinor * item.quantity;
		const lineTotalMinor =
			input.taxSettings.gstScope === 'whole-bill'
				? lineBase
				: calculateGstBreakdown(
						lineBase,
						effectiveRate,
						input.taxMode === 'inter-state',
						input.taxSettings
					).totalMinor;

		return {
			id: `est-line-${idx + 1}-${item.product.id}`,
			productId: item.product.id,
			sku: item.product.sku,
			name: item.product.name,
			unit: item.product.unit,
			quantity: item.quantity,
			unitPriceMinor: item.product.unitPriceMinor,
			taxRateBps: effectiveRate,
			lineTotalMinor
		};
	});

	const taxTotalMinor = totals.sgst + totals.cgst + totals.igst;

	return {
		id: crypto.randomUUID(),
		estimateNumber,
		customerName: input.customerName.trim() || 'Walk-in customer',
		customerPhone: input.customerPhone.trim(),
		taxMode: input.taxMode,
		lines,
		subtotalMinor: totals.taxable,
		taxTotalMinor,
		grandTotalMinor: totals.total,
		validDays,
		createdAt: now.toISOString()
	};
}

export function estimationToPrintableInvoice(est: EstimationBill): Invoice {
	return {
		id: est.id,
		displayNumber: est.estimateNumber,
		partyId: '',
		partyName: est.customerName,
		lines: est.lines,
		subtotalMinor: est.subtotalMinor,
		taxTotalMinor: est.taxTotalMinor,
		grandTotalMinor: est.grandTotalMinor,
		status: 'draft',
		reversalOfId: null,
		createdAt: est.createdAt
	};
}

export function estimationToBillDraft(est: EstimationBill): BillDraft {
	return {
		customerName: est.customerName,
		customerPhone: est.customerPhone,
		taxMode: est.taxMode,
		items: est.lines.map((line) => ({
			productId: line.productId,
			quantity: Math.max(1, line.quantity)
		}))
	};
}

export function deleteEstimation(list: EstimationBill[], id: string): EstimationBill[] {
	return list.filter((est) => est.id !== id);
}

export function loadEstimations(): EstimationBill[] {
	if (typeof window === 'undefined') return [];
	const parsed = trySync(() => {
		const raw = window.localStorage.getItem(ESTIMATIONS_STORAGE_KEY);
		if (!raw) return [] as EstimationBill[];
		const data = JSON.parse(raw);
		if (!Array.isArray(data)) return [] as EstimationBill[];
		return data.filter(
			(item): item is EstimationBill =>
				typeof item === 'object' &&
				item !== null &&
				typeof item.id === 'string' &&
				typeof item.estimateNumber === 'string' &&
				typeof item.customerName === 'string' &&
				Array.isArray(item.lines) &&
				typeof item.grandTotalMinor === 'number'
		);
	});
	return parsed.ok ? parsed.data.slice(0, MAX_ESTIMATIONS) : [];
}

export function saveEstimations(list: EstimationBill[]): void {
	if (typeof window === 'undefined') return;
	trySync(() => {
		window.localStorage.setItem(
			ESTIMATIONS_STORAGE_KEY,
			JSON.stringify(list.slice(0, MAX_ESTIMATIONS))
		);
	});
}
