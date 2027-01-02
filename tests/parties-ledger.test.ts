import { describe, expect, it } from 'vitest';
import type { LedgerEntry, PartyBalance } from '../src/lib/domain';
import {
	belongsToMode,
	buildPartyStatementHtml,
	filterPartyBalances,
	getPartySettlementStatus,
	parseRupeesInputToMinor,
	previewPaymentOutcome,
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

describe('Settled, No-Activity, Overpaid & Payment Preview (Issue #74)', () => {
	const freshCustomer: PartyBalance = {
		party: {
			id: 'p-fresh',
			name: 'Brand New Buyer',
			partyType: 'customer',
			contact: '9111111111',
			openingBalanceMinor: 0,
			createdAt: '2026-12-24T10:00:00Z'
		},
		currentBalanceMinor: 0,
		totalDebitMinor: 0,
		totalCreditMinor: 0,
		lastActivityAt: null
	};

	const openingSettledCustomer: PartyBalance = {
		party: {
			id: 'p-opening-settled',
			name: 'Opening Settled Buyer',
			partyType: 'customer',
			contact: '',
			openingBalanceMinor: 50_000,
			createdAt: '2026-12-01T10:00:00Z'
		},
		currentBalanceMinor: 0,
		totalDebitMinor: 0,
		totalCreditMinor: 50_000,
		lastActivityAt: '2026-12-10T10:00:00Z'
	};

	const overpaidCustomer: PartyBalance = {
		party: {
			id: 'p-overpaid-cust',
			name: 'Advance Customer',
			partyType: 'customer',
			contact: '9222222222',
			openingBalanceMinor: 0,
			createdAt: '2026-12-05T10:00:00Z'
		},
		currentBalanceMinor: -50_000,
		totalDebitMinor: 100_000,
		totalCreditMinor: 150_000,
		lastActivityAt: '2026-12-25T10:00:00Z'
	};

	const overpaidSupplier: PartyBalance = {
		party: {
			id: 'p-overpaid-supp',
			name: 'Advance Supplier',
			partyType: 'supplier',
			contact: '9333333333',
			openingBalanceMinor: 0,
			createdAt: '2026-12-06T10:00:00Z'
		},
		currentBalanceMinor: 30_000,
		totalDebitMinor: 80_000,
		totalCreditMinor: 50_000,
		lastActivityAt: '2026-12-26T10:00:00Z'
	};

	const dualParty: PartyBalance = {
		party: {
			id: 'p-both',
			name: 'Dual Account Co',
			partyType: 'both',
			contact: '9444444444',
			openingBalanceMinor: 0,
			createdAt: '2026-12-07T10:00:00Z'
		},
		currentBalanceMinor: 0,
		totalDebitMinor: 0,
		totalCreditMinor: 0,
		lastActivityAt: null
	};

	const mixedBalances: PartyBalance[] = [
		...sampleBalances,
		freshCustomer,
		openingSettledCustomer,
		overpaidCustomer,
		overpaidSupplier,
		dualParty
	];

	it('classifies no-activity, settled, due, and overpaid-advance accurately per mode', () => {
		expect(getPartySettlementStatus(freshCustomer, 'debtors')).toBe('no-activity');
		expect(getPartySettlementStatus(freshCustomer, 'creditors')).toBe('no-activity');
		expect(getPartySettlementStatus(freshCustomer, 'all')).toBe('no-activity');

		expect(getPartySettlementStatus(sampleBalances[2], 'debtors')).toBe('settled');
		expect(getPartySettlementStatus(openingSettledCustomer, 'debtors')).toBe('settled');

		expect(getPartySettlementStatus(sampleBalances[0], 'debtors')).toBe('due');
		expect(getPartySettlementStatus(overpaidCustomer, 'debtors')).toBe('overpaid-advance');

		expect(getPartySettlementStatus(sampleBalances[1], 'creditors')).toBe('due');
		expect(getPartySettlementStatus(overpaidSupplier, 'creditors')).toBe('overpaid-advance');

		expect(getPartySettlementStatus(overpaidCustomer, 'all')).toBe('due');
		expect(getPartySettlementStatus(overpaidSupplier, 'all')).toBe('due');
	});

	it('keeps overpaid customers in debtors and overpaid suppliers in creditors', () => {
		expect(belongsToMode(overpaidCustomer, 'debtors')).toBe(true);
		expect(belongsToMode(overpaidCustomer, 'creditors')).toBe(false);

		expect(belongsToMode(overpaidSupplier, 'creditors')).toBe(true);
		expect(belongsToMode(overpaidSupplier, 'debtors')).toBe(false);

		expect(belongsToMode(dualParty, 'debtors')).toBe(true);
		expect(belongsToMode(dualParty, 'creditors')).toBe(true);
	});

	it('matches summary pendingCount and settledCount exactly with filterPartyBalances', () => {
		for (const mode of ['debtors', 'creditors', 'all'] as const) {
			const sum = summarizePartyBalances(mixedBalances, mode);
			expect(sum.pendingCount).toBe(filterPartyBalances(mixedBalances, mode, '', 'pending').length);
			expect(sum.settledCount).toBe(filterPartyBalances(mixedBalances, mode, '', 'settled').length);
			expect(sum.totalAccounts).toBe(sum.totalParties);
			expect(sum.pendingCount + sum.settledCount + sum.noActivityCount + sum.overpaidCount).toBe(
				sum.totalAccounts
			);
		}

		const debtorSum = summarizePartyBalances(mixedBalances, 'debtors');
		expect(debtorSum.pendingCount).toBe(1);
		expect(debtorSum.settledCount).toBe(2);
		expect(debtorSum.noActivityCount).toBe(2);
		expect(debtorSum.overpaidCount).toBe(1);
		expect(debtorSum.totalAccounts).toBe(6);

		const creditorSum = summarizePartyBalances(mixedBalances, 'creditors');
		expect(creditorSum.pendingCount).toBe(1);
		expect(creditorSum.settledCount).toBe(0);
		expect(creditorSum.noActivityCount).toBe(1);
		expect(creditorSum.overpaidCount).toBe(1);
		expect(creditorSum.totalAccounts).toBe(3);
	});

	it('previews partial payment, exact settlement, and overpayment for debtors and creditors', () => {
		const debtorPartial = previewPaymentOutcome(100_000, 40_000, 'receive', 'debtors');
		expect(debtorPartial).toMatchObject({
			nextBalanceMinor: 60_000,
			willSettle: false,
			willOverpay: false
		});
		expect(debtorPartial.label).toContain('₹600.00');

		const debtorSettle = previewPaymentOutcome(100_000, 100_000, 'receive', 'debtors');
		expect(debtorSettle).toMatchObject({
			nextBalanceMinor: 0,
			willSettle: true,
			willOverpay: false
		});
		expect(debtorSettle.label).toContain('Fully Settled');

		const debtorOverpay = previewPaymentOutcome(100_000, 125_000, 'receive', 'debtors');
		expect(debtorOverpay).toMatchObject({
			nextBalanceMinor: -25_000,
			willSettle: false,
			willOverpay: true
		});
		expect(debtorOverpay.label).toContain('₹250.00');
		expect(debtorOverpay.label).toContain('Advance');

		const debtorAdvance = previewPaymentOutcome(0, 50_000, 'receive', 'debtors');
		expect(debtorAdvance).toMatchObject({
			nextBalanceMinor: -50_000,
			willSettle: false,
			willOverpay: true
		});
		expect(debtorAdvance.label).toContain('Advance');

		const creditorPartial = previewPaymentOutcome(-420_000, 120_000, 'pay', 'creditors');
		expect(creditorPartial).toMatchObject({
			nextBalanceMinor: -300_000,
			willSettle: false,
			willOverpay: false
		});
		expect(creditorPartial.label).toContain('₹3,000.00');

		const creditorSettle = previewPaymentOutcome(-420_000, 420_000, 'pay', 'creditors');
		expect(creditorSettle).toMatchObject({
			nextBalanceMinor: 0,
			willSettle: true,
			willOverpay: false
		});
		expect(creditorSettle.label).toContain('Fully Settled');

		const creditorOverpay = previewPaymentOutcome(-420_000, 500_000, 'pay', 'creditors');
		expect(creditorOverpay).toMatchObject({
			nextBalanceMinor: 80_000,
			willSettle: false,
			willOverpay: true
		});
		expect(creditorOverpay.label).toContain('₹800.00');
		expect(creditorOverpay.label).toContain('Advance');

		expect(previewPaymentOutcome(100_000, 0, 'receive', 'debtors')).toMatchObject({
			nextBalanceMinor: 100_000,
			willSettle: false,
			willOverpay: false
		});
		expect(previewPaymentOutcome(0, 0, 'receive', 'debtors')).toMatchObject({
			nextBalanceMinor: 0,
			willSettle: false,
			willOverpay: false
		});
	});
});
