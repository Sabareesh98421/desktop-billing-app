import { transport, type TransportClient } from '../../adapters';
import type { Invoice, TaxSettings } from '../../domain';
import { trySync, type Result } from '../../errors';
import { formatMinorUnits, formatTaxRate } from '../inventory/presentation';
import {
	formatInvoiceDate,
	formatInvoiceNumber,
	type InvoiceDocumentContext,
	type PrintPaperFormat
} from './invoice-document';

const PRINTER_PREFS_KEY = 'desktop-billing:printer-prefs:v1';

export interface SystemPrinter {
	name: string;
	isDefault: boolean;
	status: string;
}

export interface PrinterPreferences {
	printerName: string;
	paperFormat: PrintPaperFormat;
	copies: number;
	autoPrintOnSave: boolean;
	directThermalPrint: boolean;
	cutPaper: boolean;
	footerNote: string;
}

export const PAPER_FORMAT_OPTIONS: ReadonlyArray<{
	id: PrintPaperFormat;
	label: string;
	shortLabel: string;
	description: string;
	isThermal: boolean;
}> = [
	{
		id: 'a4',
		label: 'A4 Full Sheet (210mm)',
		shortLabel: 'A4',
		description: 'Standard laser/inkjet Tax Invoice & Estimation sheet',
		isThermal: false
	},
	{
		id: 'a5',
		label: 'A5 Half Sheet (148mm)',
		shortLabel: 'A5',
		description: 'Compact counter half-sheet for fast shop billing',
		isThermal: false
	},
	{
		id: 'thermal80',
		label: '80mm Thermal POS Roll (3 inch)',
		shortLabel: '80mm',
		description: 'Epson TM-T82, TVS RP-3200, Rugtek, Xprinter 80mm',
		isThermal: true
	},
	{
		id: 'thermal58',
		label: '58mm Thermal POS Roll (2 inch)',
		shortLabel: '58mm',
		description: 'Compact USB / Bluetooth 58mm thermal receipt printer',
		isThermal: true
	}
];

export function defaultPrinterPreferences(): PrinterPreferences {
	return {
		printerName: '',
		paperFormat: 'a4',
		copies: 1,
		autoPrintOnSave: false,
		directThermalPrint: false,
		cutPaper: true,
		footerNote: ''
	};
}

function isValidPaperFormat(v: unknown): v is PrintPaperFormat {
	return v === 'a4' || v === 'a5' || v === 'thermal80' || v === 'thermal58';
}

export function loadPrinterPreferences(): PrinterPreferences {
	const defaults = defaultPrinterPreferences();
	if (typeof window === 'undefined') return defaults;
	const parsed = trySync(() => {
		const raw = window.localStorage.getItem(PRINTER_PREFS_KEY);
		if (!raw) return defaults;
		const data = JSON.parse(raw);
		if (typeof data !== 'object' || data === null) return defaults;
		const copies =
			typeof data.copies === 'number' && Number.isSafeInteger(data.copies)
				? Math.min(5, Math.max(1, data.copies))
				: 1;
		return {
			printerName: typeof data.printerName === 'string' ? data.printerName.slice(0, 128) : '',
			paperFormat: isValidPaperFormat(data.paperFormat) ? data.paperFormat : 'a4',
			copies,
			autoPrintOnSave: Boolean(data.autoPrintOnSave),
			directThermalPrint: Boolean(data.directThermalPrint),
			cutPaper: typeof data.cutPaper === 'boolean' ? data.cutPaper : true,
			footerNote: typeof data.footerNote === 'string' ? data.footerNote.slice(0, 200) : ''
		};
	});
	return parsed.ok ? parsed.data : defaults;
}

export function savePrinterPreferences(prefs: PrinterPreferences): void {
	if (typeof window === 'undefined') return;
	trySync(() => {
		window.localStorage.setItem(PRINTER_PREFS_KEY, JSON.stringify(prefs));
	});
}

export function listSystemPrinters(
	client: TransportClient = transport
): Promise<Result<SystemPrinter[]>> {
	return client.call<SystemPrinter[]>('list_system_printers');
}

export function bytesToBase64(bytes: Uint8Array): string {
	let binary = '';
	for (let i = 0; i < bytes.length; i++) {
		binary += String.fromCharCode(bytes[i]);
	}
	return btoa(binary);
}

export function printRawReceipt(
	printerName: string,
	escPosBytes: Uint8Array,
	copies = 1,
	client: TransportClient = transport
): Promise<Result<string>> {
	return client.call<string>('print_raw_receipt', {
		printerName,
		payloadBase64: bytesToBase64(escPosBytes),
		copies: Math.min(5, Math.max(1, Math.trunc(copies)))
	});
}

function asciiClean(raw: string): string {
	return raw
		.replace(/₹/g, 'Rs.')
		.replace(/[—–]/g, '-')
		.replace(/[^\x20-\x7e]/g, ' ')
		.trim();
}

function padColumns(left: string, right: string, width: number): string {
	const l = asciiClean(left);
	const r = asciiClean(right);
	if (l.length + r.length + 1 >= width) {
		const maxLeft = Math.max(4, width - r.length - 1);
		return `${l.slice(0, maxLeft)} ${r}`;
	}
	return `${l}${' '.repeat(width - l.length - r.length)}${r}`;
}

/**
 * Generate genuine ESC/POS binary bytes for 80mm (48-col) or 58mm (32-col) thermal POS printers.
 * Supports Tax Invoices, Bills of Supply, Credit Notes, and Estimation Bills.
 */
export function buildEscPosReceiptBytes(
	ctx: InvoiceDocumentContext,
	paper: 'thermal80' | 'thermal58' = 'thermal80',
	cutPaper = true
): Uint8Array {
	const cols = paper === 'thermal58' ? 32 : 48;
	const hr = '-'.repeat(cols);
	const {
		invoice,
		taxSettings,
		customerContact,
		documentKind = 'invoice',
		validDays = 7,
		footerNote
	} = ctx;
	const isEstimation = documentKind === 'estimation';
	const invNo = formatInvoiceNumber(invoice, documentKind);
	const store = asciiClean(taxSettings.companyName || 'Desktop Billing Store');
	const shopAddress = asciiClean(taxSettings.address ?? '');
	const shopPhone = asciiClean(taxSettings.phone ?? '');
	const title = isEstimation
		? 'ESTIMATION BILL'
		: invoice.reversalOfId
			? 'CREDIT NOTE'
			: invoice.taxTotalMinor !== 0
				? 'TAX INVOICE'
				: 'BILL OF SUPPLY';

	const encoder = new TextEncoder();
	const chunks: number[] = [];
	const pushBytes = (...b: number[]) => chunks.push(...b);
	const pushLine = (text: string) => {
		for (const byte of encoder.encode(`${asciiClean(text)}\n`)) {
			chunks.push(byte);
		}
	};

	// ESC @ (Initialize printer)
	pushBytes(0x1b, 0x40);
	// Center + Bold store header
	pushBytes(0x1b, 0x61, 0x01, 0x1b, 0x45, 0x01);
	pushLine(store.slice(0, cols));
	pushBytes(0x1b, 0x45, 0x00);
	if (shopAddress) {
		for (let i = 0; i < shopAddress.length && i < cols * 2; i += cols) {
			pushLine(shopAddress.slice(i, i + cols));
		}
	}
	if (shopPhone) pushLine(`Ph: ${shopPhone}`.slice(0, cols));
	if (taxSettings.gstin) pushLine(`GSTIN: ${taxSettings.gstin}`);
	if (taxSettings.homeState) pushLine(taxSettings.homeState.slice(0, cols));
	pushBytes(0x1b, 0x45, 0x01);
	pushLine(title);
	pushBytes(0x1b, 0x45, 0x00, 0x1b, 0x61, 0x00);

	pushLine(hr);
	pushLine(padColumns(isEstimation ? 'Est No:' : 'Bill No:', invNo, cols));
	pushLine(padColumns('Date:', formatInvoiceDate(invoice.createdAt), cols));
	pushLine(padColumns(isEstimation ? 'For:' : 'To:', invoice.partyName, cols));
	if (customerContact) pushLine(padColumns('Phone:', customerContact, cols));
	pushLine(hr);

	for (const line of invoice.lines) {
		pushLine(line.name.slice(0, cols));
		const qtyRate = `${line.quantity} ${line.unit} x ${formatMinorUnits(line.unitPriceMinor)}${line.taxRateBps > 0 ? ` (${formatTaxRate(line.taxRateBps)})` : ''}`;
		const amt = `Rs.${formatMinorUnits(line.lineTotalMinor)}`;
		pushLine(padColumns(qtyRate, amt, cols));
	}

	pushLine(hr);
	pushLine(padColumns('Subtotal', `Rs.${formatMinorUnits(invoice.subtotalMinor)}`, cols));
	if (invoice.taxTotalMinor !== 0) {
		const sign = invoice.taxTotalMinor < 0 ? -1 : 1;
		const absTax = Math.abs(invoice.taxTotalMinor);
		const sgstAbs =
			taxSettings.splitMode === 'custom'
				? Math.floor((absTax * taxSettings.sgstShareBps + 5_000) / 10_000)
				: Math.floor(absTax / 2);
		const cgstAbs = absTax - sgstAbs;
		pushLine(padColumns('SGST', `Rs.${formatMinorUnits(sign * sgstAbs)}`, cols));
		pushLine(padColumns('CGST', `Rs.${formatMinorUnits(sign * cgstAbs)}`, cols));
	}
	pushBytes(0x1b, 0x45, 0x01);
	pushLine(
		padColumns(
			isEstimation ? 'EST. TOTAL' : 'GRAND TOTAL',
			`Rs.${formatMinorUnits(invoice.grandTotalMinor)}`,
			cols
		)
	);
	pushBytes(0x1b, 0x45, 0x00);
	pushLine(hr);

	// Centered footer
	pushBytes(0x1b, 0x61, 0x01);
	if (isEstimation) {
		pushLine(`Valid ${validDays} days - Estimate only`);
	}
	if (footerNote?.trim()) {
		pushLine(footerNote.trim().slice(0, cols));
	}
	pushLine('Thank you for your business!');
	pushBytes(0x1b, 0x61, 0x00);

	// Feed 4 lines for tear-off / cut
	pushBytes(0x0a, 0x0a, 0x0a, 0x0a);
	if (cutPaper) {
		// GS V 66 0 (Partial cut)
		pushBytes(0x1d, 0x56, 0x42, 0x00);
	}
	return new Uint8Array(chunks);
}

/** Build a sample Electrical & Plumbing test invoice for verifying printer setup. */
export function buildTestPrintInvoice(): Invoice {
	return {
		id: 'test-print-0001',
		displayNumber: 'TEST-PRINT-01',
		partyId: '',
		partyName: 'Walk-in Test Customer',
		lines: [
			{
				id: 'tp-1',
				productId: 'tp-p1',
				sku: 'ELC-W15',
				name: '1.5 sqmm Copper Wire',
				unit: 'coil',
				quantity: 1,
				unitPriceMinor: 145_000,
				taxRateBps: 1_800,
				lineTotalMinor: 171_100
			},
			{
				id: 'tp-2',
				productId: 'tp-p2',
				sku: 'PLM-P25',
				name: 'CPVC Pipe 25mm',
				unit: 'ft',
				quantity: 5,
				unitPriceMinor: 8_000,
				taxRateBps: 1_800,
				lineTotalMinor: 47_200
			}
		],
		subtotalMinor: 185_000,
		taxTotalMinor: 33_300,
		grandTotalMinor: 218_300,
		status: 'posted',
		reversalOfId: null,
		createdAt: new Date().toISOString()
	};
}
