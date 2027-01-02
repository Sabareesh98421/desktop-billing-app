import { describe, expect, it } from 'vitest';
import {
	buildFullExcelFallbackWorkbook,
	type EmergencyOfflineBill,
	type OfflineFallbackSnapshot
} from '../src/lib/features/backup';

const sampleSnapshot: OfflineFallbackSnapshot = {
	capturedAt: '2026-12-27T18:00:00Z',
	companyName: 'SVP Electrical & Plumbing',
	products: [
		{
			id: 'p1',
			sku: 'ELC-101',
			name: 'Copper Wire 1.5sqmm',
			unit: 'coil',
			unitPriceMinor: 150_000,
			costPriceMinor: 120_000,
			taxRateBps: 1_800,
			reorderLevel: 5,
			stockOnHand: 10
		}
	],
	invoices: [
		{
			id: 'inv-1',
			displayNumber: 'INV-2026-0001',
			partyId: 'party-1',
			partyName: 'Kumar Traders',
			lines: [
				{
					id: 'l1',
					productId: 'p1',
					sku: 'ELC-101',
					name: 'Copper Wire 1.5sqmm',
					unit: 'coil',
					quantity: 2,
					unitPriceMinor: 150_000,
					taxRateBps: 1_800,
					lineTotalMinor: 354_000
				}
			],
			subtotalMinor: 300_000,
			taxTotalMinor: 54_000,
			grandTotalMinor: 354_000,
			status: 'posted',
			reversalOfId: null,
			createdAt: '2026-12-27T12:00:00Z'
		}
	],
	partyBalances: [
		{
			party: {
				id: 'party-1',
				name: 'Kumar Traders',
				partyType: 'customer',
				contact: '9876543210',
				openingBalanceMinor: 0,
				createdAt: '2026-12-01T10:00:00Z'
			},
			currentBalanceMinor: 354_000,
			totalDebitMinor: 354_000,
			totalCreditMinor: 0,
			lastActivityAt: '2026-12-27T12:00:00Z'
		}
	],
	stockMovements: [
		{
			id: 'sm-1',
			productId: 'p1',
			quantityDelta: 12,
			reason: 'Opening stock',
			refId: null,
			balanceAfter: 12,
			createdAt: '2026-12-01T10:00:00Z'
		}
	],
	ledgerEntries: [
		{
			id: 'le-1',
			partyId: 'party-1',
			debitMinor: 354_000,
			creditMinor: 0,
			runningBalanceMinor: 354_000,
			refType: 'invoice',
			refId: 'inv-1',
			createdAt: '2026-12-27T12:00:00Z'
		}
	]
};

describe('Offline SQLite Resilience & Neat Excel (.xlsx) Fallback (Issue #34)', () => {
	it('builds a neat 6-sheet Excel (.xlsx) disaster-recovery workbook covering every business table', () => {
		const bytes = buildFullExcelFallbackWorkbook(sampleSnapshot);
		expect(bytes[0]).toBe(0x50);
		expect(bytes[1]).toBe(0x4b);
		expect(bytes[2]).toBe(0x03);
		expect(bytes[3]).toBe(0x04);

		const content = new TextDecoder('latin1').decode(bytes);
		expect(content).toContain('Overview');
		expect(content).toContain('Products &amp; Stock');
		expect(content).toContain('Sales Invoices');
		expect(content).toContain('Creditors &amp; Debtors');
		expect(content).toContain('Stock Movements');
		expect(content).toContain('Ledger Entries');
		expect(content).toContain('SVP Electrical &amp; Plumbing');
		expect(content).toContain('Purchase Price (Rs)');
		expect(content).toContain('Selling Price (Rs)');
		expect(content).toContain('1200.00'); // ₹1,200.00 purchase price
		expect(content).toContain('15000.00'); // 10 * ₹1,500 stock value
		expect(content).toContain('3540.00'); // ₹3,540.00 invoice total
	});

	it('includes an Emergency Offline Bills sheet when SQLite fallback bills are queued', () => {
		const emergency: EmergencyOfflineBill[] = [
			{
				id: 'EMG-202612-0001',
				createdAt: '2026-12-27T18:30:00Z',
				customerName: '=HYPERLINK("bad") Walk-in',
				customerPhone: '9999988888',
				taxMode: 'intra-state',
				itemSummary: '1x Copper Wire 1.5sqmm',
				subtotalMinor: 150_000,
				taxMinor: 27_000,
				grandTotalMinor: 177_000,
				reason: 'SQLite disk locked fallback'
			}
		];
		const bytes = buildFullExcelFallbackWorkbook(sampleSnapshot, emergency);
		const content = new TextDecoder('latin1').decode(bytes);
		expect(content).toContain('Emergency Offline Bills');
		expect(content).toContain('EMG-202612-0001');
		expect(content).toContain(`&apos;=HYPERLINK(&quot;bad&quot;) Walk-in`);
		expect(content).toContain('1770.00');
	});
});
