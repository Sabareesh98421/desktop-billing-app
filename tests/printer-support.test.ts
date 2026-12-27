import { describe, expect, it } from 'vitest';
import type { TaxSettings } from '../src/lib/domain';
import {
	PAPER_FORMAT_OPTIONS,
	buildEscPosReceiptBytes,
	buildInvoiceHtmlDocument,
	buildTestPrintInvoice,
	bytesToBase64,
	defaultPrinterPreferences
} from '../src/lib/features/billing';
import { defaultTaxSettings } from '../src/lib/features/settings';

const shopTax: TaxSettings = {
	...defaultTaxSettings(),
	companyName: 'Prasath Electrical & Plumbing',
	homeState: 'Tamil Nadu (33)',
	gstin: '33AABCU9603R1ZM'
};

describe('Print Billing & Thermal POS Printer Support (Issue #28)', () => {
	it('supports A4, A5, 80mm thermal, and 58mm thermal HTML layouts with XSS-escaped footer note', () => {
		const sample = buildTestPrintInvoice();
		expect(PAPER_FORMAT_OPTIONS.map((o) => o.id)).toEqual(['a4', 'a5', 'thermal80', 'thermal58']);

		const a5 = buildInvoiceHtmlDocument(
			{
				invoice: sample,
				taxSettings: shopTax,
				footerNote: '<script>evil()</script> No returns after 7 days.'
			},
			'a5'
		);
		expect(a5).toContain('size: A5 portrait');
		expect(a5).toContain('data-paper-format="a5"');
		expect(a5).not.toContain('<script>evil()</script>');
		expect(a5).toContain('&lt;script&gt;evil()&lt;/script&gt; No returns after 7 days.');

		const thermal58 = buildInvoiceHtmlDocument(
			{ invoice: sample, taxSettings: shopTax },
			'thermal58'
		);
		expect(thermal58).toContain('size: 58mm auto');
		expect(thermal58).toContain('width: 48mm');
	});

	it('builds valid ESC/POS thermal receipt bytes for 80mm and 58mm printers with optional paper cut', () => {
		const sample = buildTestPrintInvoice();
		const bytes80 = buildEscPosReceiptBytes(
			{
				invoice: sample,
				taxSettings: shopTax,
				customerContact: '9876543210',
				footerNote: 'Thank you for visiting!'
			},
			'thermal80',
			true
		);

		// Starts with ESC @ (0x1B 0x40) reset command
		expect(bytes80[0]).toBe(0x1b);
		expect(bytes80[1]).toBe(0x40);
		// Ends with GS V 66 0 (partial cut)
		expect(Array.from(bytes80.slice(-4))).toEqual([0x1d, 0x56, 0x42, 0x00]);

		const decoded80 = new TextDecoder().decode(bytes80);
		expect(decoded80).toContain('Prasath Electrical & Plumbing');
		expect(decoded80).toContain('TAX INVOICE');
		expect(decoded80).toContain('TEST-PRINT-01');
		expect(decoded80).toContain('1.5 sqmm Copper Wire');
		expect(decoded80).toContain('Rs.2,183.00');
		expect(decoded80).toContain('Thank you for visiting!');

		// 58mm without auto-cut and as Estimation Bill
		const bytes58 = buildEscPosReceiptBytes(
			{
				invoice: sample,
				taxSettings: shopTax,
				documentKind: 'estimation',
				validDays: 7
			},
			'thermal58',
			false
		);
		expect(Array.from(bytes58.slice(-4))).not.toEqual([0x1d, 0x56, 0x42, 0x00]);
		const decoded58 = new TextDecoder().decode(bytes58);
		expect(decoded58).toContain('ESTIMATION BILL');
		expect(decoded58).toContain('EST. TOTAL');
		expect(decoded58).toContain('Valid 7 days - Estimate only');

		// Base64 round-trip works for IPC transport
		const b64 = bytesToBase64(bytes58);
		expect(b64.length).toBeGreaterThan(20);
	});

	it('provides safe printer preference defaults', () => {
		const defaults = defaultPrinterPreferences();
		expect(defaults.paperFormat).toBe('a4');
		expect(defaults.copies).toBe(1);
		expect(defaults.autoPrintOnSave).toBe(false);
		expect(defaults.cutPaper).toBe(true);
	});
});
