import { describe, expect, it } from 'vitest';
import type { Invoice, Product, StockMovement } from '../src/lib/domain';
import {
	buildMonthlyReportCsv,
	buildMonthlyReportHtml,
	buildMonthlyReportPdfBytes,
	buildMonthlyReportXlsxBytes,
	computeMonthlyReport
} from '../src/lib/features/reports';

const products: Product[] = [
	{
		id: 'p-wire',
		sku: 'ELC-001',
		name: 'Copper Wire 2.5sqmm',
		unit: 'coil',
		unitPriceMinor: 200_000, // ₹2,000.00
		costPriceMinor: 0,
		taxRateBps: 1_800,
		reorderLevel: 5,
		stockOnHand: 15
	},
	{
		id: 'p-pipe',
		sku: 'PLM-002',
		name: 'UPVC Pipe 20mm',
		unit: 'ft',
		unitPriceMinor: 10_000, // ₹100.00
		costPriceMinor: 0,
		taxRateBps: 1_800,
		reorderLevel: 10,
		stockOnHand: 40
	}
];

const invoices: Invoice[] = [
	{
		id: 'inv-dec-1',
		displayNumber: 'INV-2026-0101',
		partyId: 'party-1',
		partyName: 'Kumar Electricals',
		lines: [
			{
				id: 'l1',
				productId: 'p-wire',
				sku: 'ELC-001',
				name: 'Copper Wire 2.5sqmm',
				unit: 'coil',
				quantity: 3,
				unitPriceMinor: 200_000,
				taxRateBps: 1_800,
				lineTotalMinor: 708_000
			}
		],
		subtotalMinor: 600_000,
		taxTotalMinor: 108_000,
		grandTotalMinor: 708_000,
		status: 'posted',
		reversalOfId: null,
		createdAt: '2026-12-15T10:00:00Z'
	},
	{
		id: 'inv-dec-rev-orig',
		displayNumber: 'INV-2026-0102',
		partyId: 'party-1',
		partyName: 'Reversed Sale',
		lines: [],
		subtotalMinor: 100_000,
		taxTotalMinor: 18_000,
		grandTotalMinor: 118_000,
		status: 'posted',
		reversalOfId: null,
		createdAt: '2026-12-16T10:00:00Z'
	},
	{
		id: 'inv-dec-rev-crn',
		displayNumber: 'CRN-2026-0102',
		partyId: 'party-1',
		partyName: 'Reversed Sale',
		lines: [],
		subtotalMinor: -100_000,
		taxTotalMinor: -18_000,
		grandTotalMinor: -118_000,
		status: 'reversed',
		reversalOfId: 'inv-dec-rev-orig',
		createdAt: '2026-12-16T11:00:00Z'
	},
	{
		id: 'inv-nov-1',
		displayNumber: 'INV-2026-0090',
		partyId: 'party-2',
		partyName: 'November Client',
		lines: [],
		subtotalMinor: 200_000,
		taxTotalMinor: 36_000,
		grandTotalMinor: 236_000,
		status: 'posted',
		reversalOfId: null,
		createdAt: '2026-11-20T10:00:00Z'
	}
];

const stockMovements: StockMovement[] = [
	{
		id: 'mov-dec-purchase',
		productId: 'p-wire',
		quantityDelta: 2, // 2 * 200_000 = 400_000
		reason: 'Bill import (havells-dec.pdf)',
		refId: null,
		balanceAfter: 17,
		createdAt: '2026-12-10T09:00:00Z'
	},
	{
		id: 'mov-dec-opening',
		productId: 'p-pipe',
		quantityDelta: 5, // 5 * 10_000 = 50_000
		reason: 'Purchase receipt',
		refId: null,
		balanceAfter: 45,
		createdAt: '2026-12-12T09:00:00Z'
	},
	{
		id: 'mov-dec-reversal',
		productId: 'p-wire',
		quantityDelta: 1, // MUST NOT count as purchase!
		reason: 'Invoice reversal',
		refId: 'inv-dec-rev-crn',
		balanceAfter: 18,
		createdAt: '2026-12-16T11:00:00Z'
	},
	{
		id: 'mov-dec-sale-out',
		productId: 'p-wire',
		quantityDelta: -3, // outgoing — not a purchase
		reason: 'Invoice sale',
		refId: 'inv-dec-1',
		balanceAfter: 15,
		createdAt: '2026-12-15T10:00:00Z'
	},
	{
		id: 'mov-nov-purchase',
		productId: 'p-pipe',
		quantityDelta: 10, // 100_000 in Nov
		reason: 'Supplier delivery',
		refId: null,
		balanceAfter: 40,
		createdAt: '2026-11-05T09:00:00Z'
	}
];

describe('Monthly Sales, Purchase & Combined Reports (Issue #24)', () => {
	it('computes monthly sales, purchases (excluding reversals), combined net flow, and 6-month series', () => {
		const dec = computeMonthlyReport(products, invoices, stockMovements, '2026-12');

		expect(dec.monthKey).toBe('2026-12');
		// Sales: only inv-dec-1 (inv-dec-rev-orig was reversed; inv-nov-1 is in Nov)
		expect(dec.salesCount).toBe(1);
		expect(dec.salesTaxableMinor).toBe(600_000);
		expect(dec.salesTaxMinor).toBe(108_000);
		expect(dec.salesTotalMinor).toBe(708_000);

		// Purchases: mov-dec-purchase (400_000) + mov-dec-opening (50_000) = 450_000
		// Excludes mov-dec-reversal ('Invoice reversal') and mov-dec-sale-out (< 0)
		expect(dec.purchaseCount).toBe(2);
		expect(dec.purchaseUnits).toBe(7);
		expect(dec.purchaseTotalMinor).toBe(450_000);

		// Combined
		expect(dec.netCashflowMinor).toBe(708_000 - 450_000);
		expect(dec.combinedRows).toHaveLength(3);
		expect(dec.combinedRows.map((r) => r.kind)).toEqual(['sale', 'purchase', 'purchase']);

		// 6-month trailing window (2026-07 .. 2026-12)
		expect(dec.sixMonthSeries).toHaveLength(6);
		const novPoint = dec.sixMonthSeries.find((p) => p.monthKey === '2026-11');
		expect(novPoint?.salesMinor).toBe(236_000);
		expect(novPoint?.purchaseMinor).toBe(100_000);
		expect(novPoint?.netMinor).toBe(136_000);
	});

	it('exports distinct CSVs for sales, purchase, and combined while neutralizing spreadsheet formulas', () => {
		const dangerousInvoices: Invoice[] = [
			{
				...invoices[0],
				partyName: '=CMD("calc")'
			}
		];
		const dangerousMovements: StockMovement[] = [
			{
				...stockMovements[0],
				reason: '+SUM(A1:A5)'
			}
		];
		const report = computeMonthlyReport(products, dangerousInvoices, dangerousMovements, '2026-12');

		const salesCsv = buildMonthlyReportCsv(report, 'sales');
		expect(salesCsv).toContain('Bill No,Customer');
		expect(salesCsv).toContain(`'=CMD(""calc"")`);

		const purchaseCsv = buildMonthlyReportCsv(report, 'purchase');
		expect(purchaseCsv).toContain('SKU,Product,Qty');
		expect(purchaseCsv).toContain(`'+SUM(A1:A5)`);

		const combinedCsv = buildMonthlyReportCsv(report, 'combined');
		expect(combinedCsv).toContain('SALE');
		expect(combinedCsv).toContain('PURCHASE');
		expect(combinedCsv).toContain('Net Flow (Sales - Purchases)');
	});

	it('escapes HTML injection payloads in printable monthly reports', () => {
		const xssInvoices: Invoice[] = [
			{
				...invoices[0],
				partyName: '<script>alert(1)</script>'
			}
		];
		const report = computeMonthlyReport(products, xssInvoices, stockMovements, '2026-12');
		const html = buildMonthlyReportHtml(report, 'combined', '<b>Prasath</b> Shop');

		expect(html).toContain('MONTHLY COMBINED REPORT');
		expect(html).not.toContain('<script>alert(1)</script>');
		expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
		expect(html).toContain('&lt;b&gt;Prasath&lt;/b&gt; Shop');
	});

	it('generates downloadable multi-sheet Excel (.xlsx) and offline PDF (.pdf) reports (Issue #30)', () => {
		const report = computeMonthlyReport(products, invoices, stockMovements, '2026-12');

		const xlsxBytes = buildMonthlyReportXlsxBytes(report, 'combined', 'SVP Electricals');
		// Valid PKZIP header
		expect(xlsxBytes[0]).toBe(0x50);
		expect(xlsxBytes[1]).toBe(0x4b);
		expect(xlsxBytes[2]).toBe(0x03);
		expect(xlsxBytes[3]).toBe(0x04);
		const xlsxAscii = new TextDecoder('latin1').decode(xlsxBytes);
		expect(xlsxAscii).toContain('[Content_Types].xml');
		expect(xlsxAscii).toContain('xl/workbook.xml');
		expect(xlsxAscii).toContain('Sales Register');
		expect(xlsxAscii).toContain('Purchase Register');
		expect(xlsxAscii).toContain('Combined Ledger');
		expect(xlsxAscii).toContain('SVP Electricals');
		expect(xlsxAscii).toContain('7080.00'); // exact integer-formatted ₹7,080.00 sales total

		const pdfBytes = buildMonthlyReportPdfBytes(report, 'combined', 'SVP Electricals');
		const pdfText = new TextDecoder().decode(pdfBytes);
		expect(pdfText.startsWith('%PDF-1.4\n')).toBe(true);
		expect(pdfText.trimEnd().endsWith('%%EOF')).toBe(true);
		expect(pdfText).toContain('(SVP) Tj');
		expect(pdfText).toContain('SVP Electricals');
		expect(pdfText).toContain('MONTHLY COMBINED REPORT');
		expect(pdfText).toContain('Rs.7,080.00');
		expect(pdfText).toContain('Rs.4,500.00');
	});
});
