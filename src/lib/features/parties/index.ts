import { transport, type TransportClient } from '../../adapters';
import type {
	LedgerEntry,
	NewPayment,
	NewSupplierBill,
	PartyBalance,
	Payment
} from '../../domain';
import type { Result } from '../../errors';
import { queryCache } from '../../state/cache.svelte';

export {
	belongsToMode,
	buildPartyStatementHtml,
	filterPartyBalances,
	getPartySettlementStatus,
	ledgerRefLabel,
	parseRupeesInputToMinor,
	previewPaymentOutcome,
	printPartyStatement,
	summarizePartyBalances,
	type PartyBalanceFilter,
	type PartyLedgerMode,
	type PartyLedgerSummary,
	type PartySettlementStatus,
	type PaymentOutcomePreview
} from './ledger';

export { default as PartyLedgerWorkspace } from './PartyLedgerWorkspace.svelte';

export function listPartyBalances(
	client: TransportClient = transport
): Promise<Result<PartyBalance[]>> {
	if (client !== transport) return client.call<PartyBalance[]>('list_party_balances');
	return queryCache.getOrFetch('partyBalances', () =>
		client.call<PartyBalance[]>('list_party_balances')
	);
}

export function listPartyLedger(
	partyId: string,
	client: TransportClient = transport
): Promise<Result<LedgerEntry[]>> {
	return client.call<LedgerEntry[]>('list_party_ledger', { partyId });
}

export function listAllLedgerEntries(
	client: TransportClient = transport
): Promise<Result<LedgerEntry[]>> {
	return client.call<LedgerEntry[]>('list_all_ledger_entries');
}

export function recordPayment(
	input: NewPayment,
	client: TransportClient = transport
): Promise<Result<Payment>> {
	if (client !== transport) return client.call<Payment>('record_payment', { input });
	return queryCache.runMutation(
		'record_payment',
		() => client.call<Payment>('record_payment', { input }),
		{ invalidate: ['partyBalances', 'parties'] }
	);
}

export function recordSupplierBill(
	input: NewSupplierBill,
	client: TransportClient = transport
): Promise<Result<LedgerEntry>> {
	if (client !== transport) return client.call<LedgerEntry>('record_supplier_bill', { input });
	return queryCache.runMutation(
		'record_supplier_bill',
		() => client.call<LedgerEntry>('record_supplier_bill', { input }),
		{ invalidate: ['partyBalances', 'parties'] }
	);
}
