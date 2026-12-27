import { transport, type TransportClient } from '../../adapters';
import type {
	LedgerEntry,
	NewPayment,
	NewSupplierBill,
	PartyBalance,
	Payment
} from '../../domain';
import type { Result } from '../../errors';

export {
	belongsToMode,
	buildPartyStatementHtml,
	filterPartyBalances,
	ledgerRefLabel,
	parseRupeesInputToMinor,
	printPartyStatement,
	summarizePartyBalances,
	type PartyBalanceFilter,
	type PartyLedgerMode,
	type PartyLedgerSummary
} from './ledger';

export { default as PartyLedgerWorkspace } from './PartyLedgerWorkspace.svelte';

export function listPartyBalances(
	client: TransportClient = transport
): Promise<Result<PartyBalance[]>> {
	return client.call<PartyBalance[]>('list_party_balances');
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
	return client.call<Payment>('record_payment', { input });
}

export function recordSupplierBill(
	input: NewSupplierBill,
	client: TransportClient = transport
): Promise<Result<LedgerEntry>> {
	return client.call<LedgerEntry>('record_supplier_bill', { input });
}
