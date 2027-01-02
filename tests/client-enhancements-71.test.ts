import { describe, expect, it } from 'vitest';
import type { Invoice, TaxSettings } from '../src/lib/domain';
import {
	buildEbillText,
	buildEscPosReceiptBytes,
	buildInvoiceHtmlDocument,
	buildInvoicePdfBytes
} from '../src/lib/features/billing';
import { formatPriceMargin, parseProductDraft } from '../src/lib/features/inventory';
import { defaultTaxSettings, validateTaxSettings } from '../src/lib/features/settings';

const shopTaxSettings: TaxSettings = {
	...defaultTaxSettings(),
	companyName: 'SVP Electrical & Plumbing',
	phone: '+91 98765 43210',
	address: '42 Bazaar Road, Madurai 625001',
	homeState: 'Tamil Nadu (33)',
	gstin: '33AABCU9603R1ZM'
};

const sampleInvoice: Invoice = {
	id: '71aabbcc-1111-2222-3333-444455556666',
	displayNumber: 'INV-2027-0071',
	partyId: 'party-71',
	partyName: 'Senthil Builders',
	lines: [
		{
			id: 'l-1',
			productId: 'p-1',
			sku: 'ELC-15',
			name: 'Copper Wire 1.5sqmm',
			unit: 'coil',
			quantity: 2,
			unitPriceMinor: 145_000,
			taxRateBps: 1_800,
			lineTotalMinor: 342_200
		}
	],
	subtotalMinor: 290_000,
	taxTotalMinor: 52_200,
	grandTotalMinor: 342_200,
	status: 'posted',
	reversalOfId: null,
	createdAt: '2027-01-02T09:00:00Z'
};

describe('Issue #71 client enhancements', () => {
	it('renders shop name, phone, and address at the top of HTML, PDF, E-Bill, and ESC/POS outputs', () => {
		const ctx = { invoice: sampleInvoice, taxSettings: shopTaxSettings };

		const html = buildInvoiceHtmlDocument(ctx, 'a4');
		expect(html).toContain('SVP Electrical &amp; Plumbing');
		expect(html).toContain('42 Bazaar Road, Madurai 625001');
		expect(html).toContain('Ph: +91 98765 43210');

		const pdfText = new TextDecoder().decode(buildInvoicePdfBytes(ctx, 'a4'));
		expect(pdfText).toContain('SVP Electrical & Plumbing');
		expect(pdfText).toContain('42 Bazaar Road, Madurai 625001');
		expect(pdfText).toContain('Ph: +91 98765 43210');

		const ebill = buildEbillText(ctx);
		expect(ebill).toContain('*SVP Electrical & Plumbing*');
		expect(ebill).toContain('42 Bazaar Road, Madurai 625001');
		expect(ebill).toContain('Ph: +91 98765 43210');

		const escPos = new TextDecoder().decode(buildEscPosReceiptBytes(ctx, 'thermal80', false));
		expect(escPos).toContain('SVP Electrical & Plumbing');
		expect(escPos).toContain('42 Bazaar Road, Madurai 625001');
		expect(escPos).toContain('Ph: +91 98765 43210');
	});

	it('omits blank phone and address lines cleanly and accepts legacy TaxSettings without them', () => {
		const blankTax: TaxSettings = { ...shopTaxSettings, phone: '   ', address: '' };
		const ctx = { invoice: sampleInvoice, taxSettings: blankTax };
		expect(buildInvoiceHtmlDocument(ctx, 'a4')).not.toContain('Ph:');
		expect(buildEbillText(ctx)).not.toContain('Ph:');
		expect(new TextDecoder().decode(buildInvoicePdfBytes(ctx, 'a4'))).not.toContain('Ph:');
		expect(new TextDecoder().decode(buildEscPosReceiptBytes(ctx, 'thermal80', false))).not.toContain(
			'Ph:'
		);

		const legacy: Record<string, unknown> = { ...defaultTaxSettings() };
		delete legacy.phone;
		delete legacy.address;
		const validated = validateTaxSettings(legacy);
		expect(validated?.phone).toBe('');
		expect(validated?.address).toBe('');
	});

	it('emits true A5 (420x595) and A4 (595x842) PDF MediaBox dimensions and tightened A5 HTML', () => {
		const ctx = { invoice: sampleInvoice, taxSettings: shopTaxSettings };

		const a5Pdf = new TextDecoder().decode(buildInvoicePdfBytes(ctx, 'a5'));
		expect(a5Pdf).toContain('/MediaBox [0 0 420 595]');
		expect(a5Pdf).not.toContain('/MediaBox [0 0 595 842]');

		const a4Pdf = new TextDecoder().decode(buildInvoicePdfBytes(ctx, 'a4'));
		expect(a4Pdf).toContain('/MediaBox [0 0 595 842]');

		const a5Html = buildInvoiceHtmlDocument(ctx, 'a5');
		expect(a5Html).toContain('size: A5 portrait');
		expect(a5Html).toContain('padding: 5px 4px');
		expect(a5Html).toContain('width: 220px');
	});

	it('wraps long shop address and avoids header overlap on multi-page A5 PDFs with long titles', () => {
		const longAddress =
			'42 West Bazaar Main Road, Near Clock Tower Junction, Opposite Bus Stand, Madurai 625001';
		const multiPageInvoice: Invoice = {
			...sampleInvoice,
			reversalOfId: 'orig-71',
			lines: Array.from({ length: 20 }, (_, i) => ({
				id: `l-${i + 1}`,
				productId: `p-${i + 1}`,
				sku: `ELC-${i + 1}`,
				name: `Copper Wire Coil ${i + 1}`,
				unit: 'coil',
				quantity: 1,
				unitPriceMinor: 100_000,
				taxRateBps: 1_800,
				lineTotalMinor: 118_000
			}))
		};
		const pdfText = new TextDecoder().decode(
			buildInvoicePdfBytes(
				{
					invoice: multiPageInvoice,
					taxSettings: {
						...shopTaxSettings,
						companyName: 'WWWWWWWWWWWWWWWWWW Extra Long Name',
						address: longAddress
					}
				},
				'a5'
			)
		);

		expect(pdfText).toContain('/Count 2');
		expect(pdfText).toContain('CREDIT NOTE / INVOICE REVERSAL \\(Cont.\\)');
		// Multi-line wrapped address (all 3 wrapped lines present without truncation)
		expect(pdfText).toContain('42 West Bazaar Main Road, Near');
		expect(pdfText).toContain('Clock Tower Junction, Opposite Bus');
		expect(pdfText).toContain('Stand, Madurai 625001');
		// Header block appears before first line item
		expect(pdfText.indexOf('WWWWWWWWWWWWWWW...')).toBeLessThan(pdfText.indexOf('Copper Wire Coil 1'));
		expect(pdfText.indexOf('Ph: +91 98765 43210')).toBeLessThan(pdfText.indexOf('Copper Wire Coil 1'));

		// Parse store name & continued title positions to verify non-overlapping X bounds
		const contIdx = pdfText.indexOf('CREDIT NOTE / INVOICE REVERSAL \\(Cont.\\)');
		const storeMatch = /BT \/F2 ([\d.]+) Tf 1 0 0 1 ([\d.]+) [\d.]+ Tm \(([^)]+)\) Tj ET/.exec(
			pdfText.slice(contIdx - 200, contIdx + 20)
		);
		const titleMatch =
			/BT \/F2 ([\d.]+) Tf 1 0 0 1 ([\d.]+) [\d.]+ Tm \((CREDIT NOTE \/ INVOICE REVERSAL \\\(Cont\.\\\))\) Tj ET/.exec(
				pdfText
			);
		expect(storeMatch).not.toBeNull();
		expect(titleMatch).not.toBeNull();
		const storeSize = Number(storeMatch![1]);
		const storeX = Number(storeMatch![2]);
		const storeChars = storeMatch![3].length;
		const titleStartX = Number(titleMatch![2]);
		const conservativeStoreEndX = storeX + storeChars * storeSize * 0.65;
		expect(conservativeStoreEndX).toBeLessThan(titleStartX);
	});

	it('parses and validates purchase price alongside selling price and computes integer margin', () => {
		const ok = parseProductDraft({
			sku: 'elc-wire-1',
			name: 'Copper Wire',
			unit: 'coil',
			costPrice: '1200.50',
			unitPrice: '1450.75',
			taxRate: '18',
			reorderLevel: '3'
		});
		expect(ok).toEqual({
			ok: true,
			value: {
				sku: 'ELC-WIRE-1',
				name: 'Copper Wire',
				unit: 'coil',
				costPriceMinor: 120_050,
				unitPriceMinor: 145_075,
				taxRateBps: 1_800,
				reorderLevel: 3
			}
		});

		const bad = parseProductDraft({
			sku: 'ELC-WIRE-1',
			name: 'Copper Wire',
			unit: 'coil',
			costPrice: '-10',
			unitPrice: '100',
			taxRate: '18',
			reorderLevel: '3'
		});
		expect(bad.ok).toBe(false);
		if (!bad.ok) {
			expect(bad.errors.costPrice).toBe('Enter a valid purchase price with up to 2 decimal places');
		}

		expect(formatPriceMargin(10_000, 12_500)).toBe('Margin: ₹25.00 (+25%)');
		expect(formatPriceMargin(12_500, 10_000)).toBe('Margin: -₹25.00 (-20%)');
		expect(formatPriceMargin(0, 10_000)).toBeNull();
	});
});
