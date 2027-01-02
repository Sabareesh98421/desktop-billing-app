import type { LedgerEntry, MinorUnits, PartyBalance } from '../../domain';
import { escapeHtml, formatInvoiceDate, printHtmlDocument, renderSvpLogoSvg } from '../billing';
import { formatMinorUnits } from '../inventory/presentation';

export type PartyLedgerMode = 'creditors' | 'debtors' | 'all';
export type PartyBalanceFilter = 'all' | 'pending' | 'settled';
export type PartySettlementStatus = 'settled' | 'no-activity' | 'due' | 'overpaid-advance';

export interface PaymentOutcomePreview {
	nextBalanceMinor: MinorUnits;
	willSettle: boolean;
	willOverpay: boolean;
	label: string;
}

export interface PartyLedgerSummary {
	totalParties: number;
	totalAccounts: number;
	totalReceivableMinor: MinorUnits;
	totalPayableMinor: MinorUnits;
	pendingCount: number;
	settledCount: number;
	noActivityCount: number;
	overpaidCount: number;
}

/** Parse a user-entered rupee string (e.g., "1250.50") into exact integer paise (no floats). */
export function parseRupeesInputToMinor(raw: string): MinorUnits | null {
	const cleaned = raw.trim().replace(/,/g, '');
	if (!cleaned) return 0;
	if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
	const [whole, frac = ''] = cleaned.split('.');
	const minor = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
	return Number.isSafeInteger(minor) ? minor : null;
}

export function getPartySettlementStatus(
	item: PartyBalance,
	mode: PartyLedgerMode
): PartySettlementStatus {
	if (item.currentBalanceMinor === 0) {
		const isFresh =
			item.party.openingBalanceMinor === 0 &&
			item.totalDebitMinor === 0 &&
			item.totalCreditMinor === 0 &&
			!item.lastActivityAt;
		return isFresh ? 'no-activity' : 'settled';
	}
	switch (mode) {
		case 'debtors':
			return item.currentBalanceMinor > 0 ? 'due' : 'overpaid-advance';
		case 'creditors':
			return item.currentBalanceMinor < 0 ? 'due' : 'overpaid-advance';
		case 'all':
			return 'due';
	}
}

export function belongsToMode(item: PartyBalance, mode: PartyLedgerMode): boolean {
	switch (mode) {
		case 'all':
			return true;
		case 'creditors':
			return item.party.partyType === 'supplier' || item.party.partyType === 'both';
		case 'debtors':
			return item.party.partyType === 'customer' || item.party.partyType === 'both';
	}
}

export function filterPartyBalances(
	items: PartyBalance[],
	mode: PartyLedgerMode,
	query: string,
	statusFilter: PartyBalanceFilter
): PartyBalance[] {
	const q = query.trim().toLowerCase();
	return items
		.filter((item) => belongsToMode(item, mode))
		.filter((item) => {
			const status = getPartySettlementStatus(item, mode);
			switch (statusFilter) {
				case 'pending':
					return status === 'due';
				case 'settled':
					return status === 'settled';
				case 'all':
					return true;
			}
		})
		.filter((item) => {
			if (!q) return true;
			return (
				item.party.name.toLowerCase().includes(q) ||
				item.party.contact.toLowerCase().includes(q)
			);
		})
		.sort((a, b) => Math.abs(b.currentBalanceMinor) - Math.abs(a.currentBalanceMinor));
}

export function summarizePartyBalances(
	items: PartyBalance[],
	mode: PartyLedgerMode
): PartyLedgerSummary {
	const scoped = items.filter((item) => belongsToMode(item, mode));
	let totalReceivableMinor = 0;
	let totalPayableMinor = 0;
	let pendingCount = 0;
	let settledCount = 0;
	let noActivityCount = 0;
	let overpaidCount = 0;

	for (const item of scoped) {
		if (item.currentBalanceMinor > 0) {
			totalReceivableMinor += item.currentBalanceMinor;
		} else if (item.currentBalanceMinor < 0) {
			totalPayableMinor += Math.abs(item.currentBalanceMinor);
		}
		switch (getPartySettlementStatus(item, mode)) {
			case 'due':
				pendingCount += 1;
				break;
			case 'settled':
				settledCount += 1;
				break;
			case 'no-activity':
				noActivityCount += 1;
				break;
			case 'overpaid-advance':
				overpaidCount += 1;
				break;
		}
	}

	return {
		totalParties: scoped.length,
		totalAccounts: scoped.length,
		totalReceivableMinor,
		totalPayableMinor,
		pendingCount,
		settledCount,
		noActivityCount,
		overpaidCount
	};
}

export function previewPaymentOutcome(
	currentBalanceMinor: MinorUnits,
	amountMinor: MinorUnits,
	direction: 'receive' | 'pay',
	mode: PartyLedgerMode
): PaymentOutcomePreview {
	if (amountMinor <= 0) {
		return {
			nextBalanceMinor: currentBalanceMinor,
			willSettle: false,
			willOverpay: false,
			label:
				currentBalanceMinor === 0
					? 'Already Settled (₹0.00)'
					: `Current balance: ₹${formatMinorUnits(Math.abs(currentBalanceMinor))}`
		};
	}

	const nextBalanceMinor =
		direction === 'receive'
			? currentBalanceMinor - amountMinor
			: currentBalanceMinor + amountMinor;

	if (nextBalanceMinor === 0) {
		return {
			nextBalanceMinor: 0,
			willSettle: true,
			willOverpay: false,
			label: 'Account will be Fully Settled (₹0.00)'
		};
	}

	const advanceTerm =
		mode === 'creditors' || (mode === 'all' && direction === 'pay')
			? 'Advance Paid'
			: 'Advance Credit';
	const willOverpay =
		mode === 'creditors'
			? nextBalanceMinor > 0
			: mode === 'debtors'
				? nextBalanceMinor < 0
				: direction === 'receive'
					? nextBalanceMinor < 0
					: nextBalanceMinor > 0;

	if (willOverpay) {
		const crossedZero =
			(advanceTerm === 'Advance Credit' && currentBalanceMinor > 0) ||
			(advanceTerm === 'Advance Paid' && currentBalanceMinor < 0);
		const amt = formatMinorUnits(Math.abs(nextBalanceMinor));
		return {
			nextBalanceMinor,
			willSettle: false,
			willOverpay: true,
			label: crossedZero
				? `Exceeds due by ₹${amt} — will record as ${advanceTerm}`
				: `Will record as ${advanceTerm} (₹${amt})`
		};
	}

	return {
		nextBalanceMinor,
		willSettle: false,
		willOverpay: false,
		label: `Remaining due: ₹${formatMinorUnits(Math.abs(nextBalanceMinor))}`
	};
}

export function ledgerRefLabel(refType: string): string {
	switch (refType) {
		case 'invoice':
			return 'Sales Invoice';
		case 'invoice_reversal':
			return 'Invoice Reversal';
		case 'payment_in':
			return 'Payment Received';
		case 'payment_out':
			return 'Supplier Payment';
		case 'purchase_bill':
			return 'Supplier Purchase Bill';
		default:
			return refType;
	}
}

export function buildPartyStatementHtml(
	balance: PartyBalance,
	entries: LedgerEntry[],
	companyName: string
): string {
	const store = companyName.trim() || 'SVP';
	const logoSvg = renderSvpLogoSvg(36);
	const current = balance.currentBalanceMinor;
	const statusText =
		current > 0
			? `Receivable (Debtor Owes ₹${formatMinorUnits(current)})`
			: current < 0
				? `Payable (Shop Owes ₹${formatMinorUnits(Math.abs(current))})`
				: 'Settled (₹0.00)';

	const rowsHtml =
		entries.length === 0
			? '<tr><td colspan="6" style="text-align:center;color:#6b7280;padding:16px">No ledger entries recorded yet.</td></tr>'
			: entries
					.map(
						(e) => `<tr>
				<td class="mono">${escapeHtml(formatInvoiceDate(e.createdAt))}</td>
				<td>${escapeHtml(ledgerRefLabel(e.refType))}</td>
				<td class="mono">${escapeHtml(e.refId)}</td>
				<td class="num">${e.debitMinor > 0 ? `₹${formatMinorUnits(e.debitMinor)}` : '—'}</td>
				<td class="num">${e.creditMinor > 0 ? `₹${formatMinorUnits(e.creditMinor)}` : '—'}</td>
				<td class="num strong">${e.runningBalanceMinor < 0 ? '-' : ''}₹${formatMinorUnits(Math.abs(e.runningBalanceMinor))}</td>
			</tr>`
					)
					.join('');

	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Account Statement - ${escapeHtml(balance.party.name)}</title>
<style>
	@page { size: A4 portrait; margin: 14mm; }
	* { box-sizing: border-box; }
	body { margin: 0; padding: 16px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #111827; font-size: 12px; }
	.header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #00288e; padding-bottom: 10px; margin-bottom: 12px; }
	.brand { display: flex; align-items: center; gap: 10px; }
	h1 { margin: 0; font-size: 18px; color: #00288e; }
	.meta { color: #4b5563; font-size: 11px; }
	.summary { display: flex; justify-content: space-between; gap: 12px; background: #f8f7fc; border: 1px solid #d1d5db; border-radius: 4px; padding: 10px; margin-bottom: 14px; }
	table { width: 100%; border-collapse: collapse; }
	th, td { padding: 7px 6px; border-bottom: 1px solid #e5e7eb; text-align: left; }
	th { background: #f3f4f6; font-size: 10px; text-transform: uppercase; color: #374151; }
	.num { text-align: right; white-space: nowrap; font-family: ui-monospace, Menlo, Consolas, monospace; }
	.mono { font-family: ui-monospace, Menlo, Consolas, monospace; white-space: nowrap; }
	.strong { font-weight: 600; }
</style>
</head>
<body>
	<div class="header">
		<div class="brand">
			${logoSvg}
			<div>
				<h1>${escapeHtml(store)}</h1>
				<div class="meta">PARTY ACCOUNT STATEMENT</div>
			</div>
		</div>
		<div style="text-align:right">
			<div class="strong">${escapeHtml(balance.party.name)}</div>
			${balance.party.contact ? `<div class="mono meta">${escapeHtml(balance.party.contact)}</div>` : ''}
		</div>
	</div>
	<div class="summary">
		<div>
			<div class="meta">Opening Balance</div>
			<div class="mono strong">${balance.party.openingBalanceMinor < 0 ? '-' : ''}₹${formatMinorUnits(Math.abs(balance.party.openingBalanceMinor))}</div>
		</div>
		<div>
			<div class="meta">Total Debit / Credit</div>
			<div class="mono">Dr ₹${formatMinorUnits(balance.totalDebitMinor)} · Cr ₹${formatMinorUnits(balance.totalCreditMinor)}</div>
		</div>
		<div style="text-align:right">
			<div class="meta">Closing Balance</div>
			<div class="strong">${escapeHtml(statusText)}</div>
		</div>
	</div>
	<table>
		<thead>
			<tr><th>Date</th><th>Entry Type</th><th>Reference</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Running Balance</th></tr>
		</thead>
		<tbody>${rowsHtml}</tbody>
	</table>
</body>
</html>`;
}

export function printPartyStatement(
	balance: PartyBalance,
	entries: LedgerEntry[],
	companyName: string
): boolean {
	return printHtmlDocument(buildPartyStatementHtml(balance, entries, companyName));
}
