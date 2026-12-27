import { describe, expect, it } from 'vitest';
import type { LedgerEntry, PartyBalance } from '../src/lib/domain';
import {
	buildPartyStatementHtml,
	filterPartyBalances,
	parseRupeesInputToMinor,
	summarizePartyBalances
} from '../src/lib/features/parties';

const sampleBalances: PartyBalance[] = [
	{
		party: {
			id: 'p-debtor',
			name: 'Arun Electrical Works',
			partyType: 'customer',
			contact: '9876543210',
			openingBalanceMinor: 50_000,
			createdAt: '2026-12-01T10:00:00Z'
		},
		currentBalanceMinor: 125_000, // owes shop ₹1,250.00
		totalDebitMinor: 150_000,
		totalCreditMinor: 75_000,
		lastActivityAt: '2026-12-20T10:00:00Z'
	},
	{
		party: {
			id: 'p-creditor',
			name: 'Astral Pipes Agency',
			partyType: 'supplier',
			contact: '9000012345',
			openingBalanceMinor: 0,
			createdAt: '2026-12-02T10:00:00Z'
		},
		currentBalanceMinor: -420_000, // shop owes supplier ₹4,200.00
		totalDebitMinor: 100_000,
		totalCreditMinor: 520_000,
		lastActivityAt: '2026-12-22T10:00:00Z'
	},
	{
		party: {
			id: 'p-settled',
			name: 'Settled Buyer',
			partyType: 'customer',
			contact: '',
			openingBalanceMinor: 0,
			createdAt: '2026-12-03T10:00:00Z'
		},
		currentBalanceMinor: 0,
		totalDebitMinor: 10_000,
		totalCreditMinor: 10_000,
		lastActivityAt: '2026-12-23T10:00:00Z'
	}
];

describe('Creditors, Debtors & Party Ledger (Issue #32)', () => {
	it('parses rupee inputs cleanly into integer paise without floating-point errors', () => {
		expect(parseRupeesInputToMinor('1250.50')).toBe(125_050);
		expect(parseRupeesInputToMinor('1,000')).toBe(100_000);
		expect(parseRupeesInputToMinor('0.05')).toBe(5);
		expect(parseRupeesInputToMinor('')).toBe(0);
		expect(parseRupeesInputToMinor('-50')).toBeNull();
		expect(parseRupeesInputToMinor('12.345')).toBeNull();
	});

	it('separates creditors and debtors accurately and computes summary totals', () => {
		const debtorSum = summarizePartyBalances(sampleBalances, 'debtors');
		expect(debtorSum.totalParties).toBe(2);
		expect(debtorSum.totalReceivableMinor).toBe(125_000);
		expect(debtorSum.pendingCount).toBe(1);
		expect(debtorSum.settledCount).toBe(1);

		const creditorSum = summarizePartyBalances(sampleBalances, 'creditors');
		expect(creditorSum.totalParties).toBe(1);
		expect(creditorSum.totalPayableMinor).toBe(420_000);
		expect(creditorSum.pendingCount).toBe(1);

		const pendingDebtors = filterPartyBalances(sampleBalances, 'debtors', '', 'pending');
		expect(pendingDebtors.map((b) => b.party.id)).toEqual(['p-debtor']);

		const settledDebtors = filterPartyBalances(sampleBalances, 'debtors', '', 'settled');
		expect(settledDebtors.map((b) => b.party.id)).toEqual(['p-settled']);
	});

	it('renders an XSS-safe printable party statement with the SVP logo', () => {
		const xssBalance: PartyBalance = {
			...sampleBalances[1],
			party: { ...sampleBalances[1].party, name: '<script>alert(1)</script> Supplier' }
		};
		const entries: LedgerEntry[] = [
			{
				id: 'e1',
				partyId: 'p-creditor',
				debitMinor: 0,
				creditMinor: 520_000,
				runningBalanceMinor: -520_000,
				refType: 'purchase_bill',
				refId: 'SUP-001',
				createdAt: '2026-12-20T10:00:00Z'
			}
		];
		const html = buildPartyStatementHtml(xssBalance, entries, 'SVP Electricals');
		expect(html).toContain('SVP Enterprise Symbol');
		expect(html).toContain('SVP Electricals');
		expect(html).toContain('SUP-001');
		expect(html).not.toContain('<script>alert(1)</script>');
		expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; Supplier');
	});
});
