import { transport, type TransportClient } from '../../adapters';
import type { Invoice, NewInvoice, NewParty, Party } from '../../domain';
import type { Result } from '../../errors';
import { queryCache } from '../../state/cache.svelte';

export {
	filterCustomerSuggestions,
	normalizeCustomerName,
	normalizeCustomerPhone,
	resolveCustomerMatch,
	type CustomerMatchResult
} from './customer-match';

export {
	clearActiveDraft,
	discardHeldBill,
	hasDraftContent,
	holdBillDraft,
	loadActiveDraft,
	loadHeldBills,
	resumeHeldBill,
	saveActiveDraft,
	saveHeldBills,
	type BillDraft,
	type HeldBill,
	type HeldBillItem
} from './hold-bills';

export { buildSvpPdfBadgeOps, getActiveBrandLogoSrc, renderSvpLogoSvg } from './brand-logo';

export {
	buildEstimationBill,
	deleteEstimation,
	estimationToBillDraft,
	estimationToPrintableInvoice,
	loadEstimations,
	nextEstimationNumber,
	saveEstimations,
	type CreateEstimationInput,
	type EstimationBill
} from './estimations';

export {
	buildEbillText,
	buildInvoiceHtmlDocument,
	buildInvoicePdfBytes,
	buildWhatsAppEbillUrl,
	downloadBlobFile,
	escapeHtml,
	formatInvoiceDate,
	formatInvoiceNumber,
	printHtmlDocument,
	printInvoiceDocument,
	type BillDocumentKind,
	type InvoiceDocumentContext,
	type PrintPaperFormat
} from './invoice-document';

export {
	PAPER_FORMAT_OPTIONS,
	buildEscPosReceiptBytes,
	buildTestPrintInvoice,
	bytesToBase64,
	defaultPrinterPreferences,
	listSystemPrinters,
	loadPrinterPreferences,
	printRawReceipt,
	savePrinterPreferences,
	type PrinterPreferences,
	type SystemPrinter
} from './printer';

export { default as InvoiceDocumentDialog } from './InvoiceDocumentDialog.svelte';

export function createParty(
	input: NewParty,
	client: TransportClient = transport
): Promise<Result<Party>> {
	if (client !== transport) return client.call<Party>('create_party', { input });
	return queryCache.runMutation(
		'create_party',
		() => client.call<Party>('create_party', { input }),
		{ invalidate: ['parties', 'partyBalances'] }
	);
}

export function listParties(client: TransportClient = transport): Promise<Result<Party[]>> {
	if (client !== transport) return client.call<Party[]>('list_parties');
	return queryCache.getOrFetch('parties', () => client.call<Party[]>('list_parties'));
}

export function createInvoice(
	input: NewInvoice,
	client: TransportClient = transport
): Promise<Result<Invoice>> {
	if (client !== transport) return client.call<Invoice>('create_invoice', { input });
	return queryCache.runMutation(
		'create_invoice',
		() => client.call<Invoice>('create_invoice', { input }),
		{ invalidate: ['invoices', 'products', 'parties', 'partyBalances', 'stockMovements'] }
	);
}

export function listInvoices(client: TransportClient = transport): Promise<Result<Invoice[]>> {
	if (client !== transport) return client.call<Invoice[]>('list_invoices');
	return queryCache.getOrFetch('invoices', () => client.call<Invoice[]>('list_invoices'));
}

export function reverseInvoice(
	invoiceId: string,
	client: TransportClient = transport
): Promise<Result<Invoice>> {
	if (client !== transport) return client.call<Invoice>('reverse_invoice', { invoiceId });
	return queryCache.runMutation(
		'reverse_invoice',
		() => client.call<Invoice>('reverse_invoice', { invoiceId }),
		{ invalidate: ['invoices', 'products', 'parties', 'partyBalances', 'stockMovements'] }
	);
}
