import { transport, type TransportClient } from '../../adapters';
import type { Invoice, NewInvoice, NewParty, Party } from '../../domain';
import type { Result } from '../../errors';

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
	CHEAT_SHEET_SHORTCUT_OPTIONS,
	autoAssignUniqueCheatCodes,
	defaultCheatSheetConfig,
	isValidCheatCode,
	loadCheatSheetConfig,
	matchesCheatSheetShortcut,
	normalizeCheatCode,
	saveCheatSheetConfig,
	searchProductsWithCheatSheet,
	setProductCheatEntry,
	type CheatSheetConfig,
	type CheatSheetMutationResult,
	type CheatSheetShortcutKey,
	type ProductCheatEntry,
	type ProductWithCheatMeta
} from './cheat-sheet';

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
	return client.call<Party>('create_party', { input });
}

export function listParties(client: TransportClient = transport): Promise<Result<Party[]>> {
	return client.call<Party[]>('list_parties');
}

export function createInvoice(
	input: NewInvoice,
	client: TransportClient = transport
): Promise<Result<Invoice>> {
	return client.call<Invoice>('create_invoice', { input });
}

export function listInvoices(client: TransportClient = transport): Promise<Result<Invoice[]>> {
	return client.call<Invoice[]>('list_invoices');
}

export function reverseInvoice(
	invoiceId: string,
	client: TransportClient = transport
): Promise<Result<Invoice>> {
	return client.call<Invoice>('reverse_invoice', { invoiceId });
}
