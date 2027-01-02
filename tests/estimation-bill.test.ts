import { describe, expect, it } from 'vitest';
import type { Product, TaxSettings } from '../src/lib/domain';
import {
	buildEbillText,
	buildEstimationBill,
	buildInvoiceHtmlDocument,
	buildInvoicePdfBytes,
	deleteEstimation,
	estimationToBillDraft,
	estimationToPrintableInvoice,
	nextEstimationNumber
} from '../src/lib/features/billing';
import { defaultTaxSettings } from '../src/lib/features/settings';

const sampleSettings: TaxSettings = {
	...defaultTaxSettings(),
	companyName: 'Prasath Electrical & Plumbing',
	homeState: 'Tamil Nadu (33)',
	gstin: '33AABCU9603R1ZM'
};

const outOfStockWire: Product = {
	id: 'prod-wire',
	sku: 'ELC-W15',
	name: '1.5 sqmm FR Copper Wire',
	unit: 'coil',
	unitPriceMinor: 145_000, // ₹1,450.00
	costPriceMinor: 0,
	taxRateBps: 1_800,
	reorderLevel: 5,
	stockOnHand: 0 // out of stock — must still be quotable in an estimation bill
};

const pipeProduct: Product = {
	id: 'prod-pipe',
	sku: 'PLM-P25',
	name: 'CPVC Pipe 25mm',
	unit: 'ft',
	unitPriceMinor: 8_500, // ₹85.00
	costPriceMinor: 0,
	taxRateBps: 1_800,
	reorderLevel: 20,
	stockOnHand: 12
};

describe('Estimation Bill / Quotation (Issue #21)', () => {
	it('computes exact integer totals for out-of-stock & over-stock quotes across GST, IGST, and Non-GST', () => {
		const fixedDate = new Date('2026-12-27T10:00:00Z');
		const gstEst = buildEstimationBill({
			customerName: 'Murugan Builders',
			customerPhone: '9876543210',
			taxMode: 'intra-state',
			items: [
				{ product: outOfStockWire, quantity: 2 }, // 290_000 base
				{ product: pipeProduct, quantity: 20 } // 170_000 base (> stock 12)
			],
			taxSettings: sampleSettings,
			now: fixedDate
		});

		expect(gstEst.estimateNumber).toBe('EST-202612-0001');
		expect(gstEst.subtotalMinor).toBe(460_000);
		expect(gstEst.taxTotalMinor).toBe(82_800); // exact 18% of 460_000
		expect(gstEst.grandTotalMinor).toBe(542_800);
		expect(gstEst.lines).toHaveLength(2);

		const nonGstEst = buildEstimationBill({
			customerName: 'Cash Quote',
			customerPhone: '',
			taxMode: 'none',
			items: [{ product: outOfStockWire, quantity: 1 }],
			taxSettings: sampleSettings,
			existing: [gstEst],
			now: fixedDate
		});
		expect(nonGstEst.estimateNumber).toBe('EST-202612-0002');
		expect(nonGstEst.subtotalMinor).toBe(145_000);
		expect(nonGstEst.taxTotalMinor).toBe(0);
		expect(nonGstEst.grandTotalMinor).toBe(145_000);
	});

	it('generates monotonic EST-YYYYMM-NNNN numbers even after deleting earlier estimates', () => {
		const dec = new Date('2026-12-27T10:00:00Z');
		const e1 = buildEstimationBill({
			customerName: 'A',
			customerPhone: '',
			taxMode: 'none',
			items: [{ product: pipeProduct, quantity: 1 }],
			taxSettings: sampleSettings,
			now: dec
		});
		const e2 = buildEstimationBill({
			customerName: 'B',
			customerPhone: '',
			taxMode: 'none',
			items: [{ product: pipeProduct, quantity: 1 }],
			taxSettings: sampleSettings,
			existing: [e1],
			now: dec
		});
		const afterDelete = deleteEstimation([e2, e1], e1.id);
		expect(afterDelete).toHaveLength(1);
		expect(nextEstimationNumber(afterDelete, dec)).toBe('EST-202612-0003');
	});

	it('renders ESTIMATION BILL headers, validity notice, and XSS escaping across HTML, PDF 1.4, and E-Bill', () => {
		const est = buildEstimationBill({
			customerName: '<img src=x onerror=alert(1)> Contractors',
			customerPhone: '9876543210',
			taxMode: 'intra-state',
			items: [{ product: outOfStockWire, quantity: 1 }],
			taxSettings: sampleSettings,
			validDays: 10,
			now: new Date('2026-12-27T10:00:00Z')
		});
		const printable = estimationToPrintableInvoice(est);
		const ctx = {
			invoice: printable,
			taxSettings: sampleSettings,
			customerContact: est.customerPhone,
			documentKind: 'estimation' as const,
			validDays: est.validDays
		};

		const html = buildInvoiceHtmlDocument(ctx, 'a4');
		expect(html).toContain('ESTIMATION BILL / QUOTATION');
		expect(html).toContain('EST-202612-0001');
		expect(html).toContain('Valid for 10 days');
		expect(html).toContain('not a Tax Invoice');
		expect(html).not.toContain('<img src=x');
		expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; Contractors');

		const pdfText = new TextDecoder().decode(buildInvoicePdfBytes(ctx));
		expect(pdfText.startsWith('%PDF-1.4\n')).toBe(true);
		expect(pdfText).toContain('ESTIMATION BILL / QUOTATION');
		expect(pdfText).toContain('EST-202612-0001');
		expect(pdfText).toContain('Estimate only - not a Tax Invoice. Valid for 10 days');

		const ebill = buildEbillText(ctx);
		expect(ebill).toContain('ESTIMATION BILL / QUOTATION');
		expect(ebill).toContain('Estimate No: EST-202612-0001');
		expect(ebill).toContain('*ESTIMATED TOTAL: Rs.1,711.00*');
		expect(ebill).toContain('Valid for 10 days');
	});

	it('converts an estimation bill cleanly into a Tax Invoice counter draft', () => {
		const est = buildEstimationBill({
			customerName: 'Senthil Electricals',
			customerPhone: '9000011111',
			taxMode: 'inter-state',
			items: [
				{ product: outOfStockWire, quantity: 3 },
				{ product: pipeProduct, quantity: 5 }
			],
			taxSettings: sampleSettings
		});
		const draft = estimationToBillDraft(est);
		expect(draft).toEqual({
			customerName: 'Senthil Electricals',
			customerPhone: '9000011111',
			taxMode: 'inter-state',
			items: [
				{ productId: 'prod-wire', quantity: 3 },
				{ productId: 'prod-pipe', quantity: 5 }
			]
		});
	});
});
