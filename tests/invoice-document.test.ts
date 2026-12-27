import { describe, expect, it } from 'vitest';
import type { Invoice, TaxSettings } from '../src/lib/domain';
import {
	buildEbillText,
	buildInvoiceHtmlDocument,
	buildInvoicePdfBytes,
	buildWhatsAppEbillUrl,
	formatInvoiceNumber
} from '../src/lib/features/billing';
import { defaultTaxSettings } from '../src/lib/features/settings';

const sampleSettings: TaxSettings = {
	...defaultTaxSettings(),
	companyName: 'SVP Hardware & Pipes',
	homeState: 'Tamil Nadu',
	gstin: '33AABCU9603R1ZM'
};

const sampleInvoice: Invoice = {
	id: '9a8b7c6d-1234-5678-90ab-cdef12345678',
	displayNumber: null,
	partyId: 'party-1',
	partyName: 'Karthik Traders',
	lines: [
		{
			id: 'line-1',
			productId: 'prod-1',
			sku: 'PLM-101',
			name: 'UPVC Pipe 1in',
			unit: 'pcs',
			quantity: 4,
			unitPriceMinor: 24_500,
			taxRateBps: 1_800,
			lineTotalMinor: 115_640
		},
		{
			id: 'line-2',
			productId: 'prod-2',
			sku: 'ELC-202',
			name: 'Copper Wire 90m',
			unit: 'roll',
			quantity: 1,
			unitPriceMinor: 150_000,
			taxRateBps: 1_800,
			lineTotalMinor: 177_000
		}
	],
	subtotalMinor: 248_000,
	taxTotalMinor: 44_640,
	grandTotalMinor: 292_640,
	status: 'posted',
	reversalOfId: null,
	createdAt: '2026-12-25T10:30:00Z'
};

describe('Invoice printing, offline PDF generation, and E-Bill sharing (Issue #13)', () => {
	it('formats display numbers and fallback INV/CRN prefixes deterministically', () => {
		expect(formatInvoiceNumber(sampleInvoice)).toBe('INV-9A8B7C6D');
		expect(formatInvoiceNumber({ ...sampleInvoice, displayNumber: 'INV-2026-0042' })).toBe(
			'INV-2026-0042'
		);
		expect(formatInvoiceNumber({ ...sampleInvoice, reversalOfId: 'orig-id' })).toBe(
			'CRN-9A8B7C6D'
		);
	});

	it('generates a valid offline PDF 1.4 binary containing store, GSTIN, items, and integer totals', () => {
		const bytes = buildInvoicePdfBytes({
			invoice: sampleInvoice,
			taxSettings: sampleSettings,
			customerContact: '9876543210'
		});
		const text = new TextDecoder().decode(bytes);
		expect(text.startsWith('%PDF-1.4\n')).toBe(true);
		expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
		expect(text).toContain('SVP Hardware & Pipes');
		expect(text).toContain('GSTIN: 33AABCU9603R1ZM');
		expect(text).toContain('INV-9A8B7C6D');
		expect(text).toContain('UPVC Pipe 1in');
		expect(text).toContain('Rs.2,926.40');
		expect(text).toContain('Rs.223.20'); // exact half SGST/CGST of 446.40
	});

	it('escapes HTML injection payloads in printable A4 and 80mm thermal documents', () => {
		const xssInvoice: Invoice = {
			...sampleInvoice,
			partyName: '<script>alert("xss")</script> & Co'
		};
		const a4 = buildInvoiceHtmlDocument({ invoice: xssInvoice, taxSettings: sampleSettings }, 'a4');
		expect(a4).toContain('data-paper-format="a4"');
		expect(a4).toContain('size: A4 portrait');
		expect(a4).not.toContain('<script>alert');
		expect(a4).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; Co');

		const thermal = buildInvoiceHtmlDocument(
			{ invoice: sampleInvoice, taxSettings: sampleSettings },
			'thermal80'
		);
		expect(thermal).toContain('data-paper-format="thermal80"');
		expect(thermal).toContain('size: 80mm auto');
	});

	it('builds formatted E-Bill text and WhatsApp share URLs with Indian phone normalization', () => {
		const text = buildEbillText({
			invoice: sampleInvoice,
			taxSettings: sampleSettings,
			customerContact: '9876543210'
		});
		expect(text).toContain('*SVP Hardware & Pipes*');
		expect(text).toContain('INV-9A8B7C6D');
		expect(text).toContain('*GRAND TOTAL: Rs.2,926.40*');

		const url = buildWhatsAppEbillUrl(text, '98765-43210');
		expect(url.startsWith('https://wa.me/919876543210?text=')).toBe(true);

		const noPhoneUrl = buildWhatsAppEbillUrl(text, '');
		expect(noPhoneUrl.startsWith('https://wa.me/?text=')).toBe(true);
	});

	it('embeds the official SVP brand logo alongside configurable business name in HTML and PDF prints (Issue #29)', () => {
		const customTax: TaxSettings = {
			...sampleSettings,
			companyName: 'Prasath Electrical & Plumbing Depot'
		};
		const html = buildInvoiceHtmlDocument({ invoice: sampleInvoice, taxSettings: customTax }, 'a4');
		expect(html).toContain('SVP Enterprise Symbol');
		expect(html).toContain('aria-label="SVP Logo"');
		expect(html).toContain('Prasath Electrical &amp; Plumbing Depot');

		const pdfText = new TextDecoder().decode(
			buildInvoicePdfBytes({ invoice: sampleInvoice, taxSettings: customTax })
		);
		expect(pdfText).toContain('(SVP) Tj');
		expect(pdfText).toContain('Prasath Electrical & Plumbing Depot');
	});
});
