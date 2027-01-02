import type {
	Invoice,
	LedgerEntry,
	MinorUnits,
	PartyBalance,
	Product,
	StockMovement
} from '../../domain';
import { trySync } from '../../errors';
import { formatInvoiceDate, formatInvoiceNumber } from '../billing';
import { formatTaxRate } from '../inventory/presentation';
import { ledgerRefLabel } from '../parties';
import {
	buildXlsxWorkbookBytes,
	minorUnitsToXlsxCell,
	type XlsxSheetSpec
} from '../reports';

const SNAPSHOT_KEY = 'desktop-billing:excel-fallback-snapshot:v1';
const EMERGENCY_BILLS_KEY = 'desktop-billing:emergency-excel-bills:v1';
const MAX_EMERGENCY_BILLS = 200;

export interface EmergencyOfflineBill {
	id: string;
	createdAt: string;
	customerName: string;
	customerPhone: string;
	taxMode: string;
	itemSummary: string;
	subtotalMinor: MinorUnits;
	taxMinor: MinorUnits;
	grandTotalMinor: MinorUnits;
	reason: string;
}

export interface OfflineFallbackSnapshot {
	capturedAt: string;
	companyName: string;
	products: Product[];
	invoices: Invoice[];
	partyBalances: PartyBalance[];
	stockMovements: StockMovement[];
	ledgerEntries: LedgerEntry[];
}

export function saveOfflineFallbackSnapshot(snapshot: OfflineFallbackSnapshot): void {
	if (typeof window === 'undefined') return;
	trySync(() => {
		window.localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshot));
	});
}

export function loadOfflineFallbackSnapshot(): OfflineFallbackSnapshot | null {
	if (typeof window === 'undefined') return null;
	const parsed = trySync(() => {
		const raw = window.localStorage.getItem(SNAPSHOT_KEY);
		if (!raw) return null;
		const data = JSON.parse(raw) as Partial<OfflineFallbackSnapshot>;
		if (typeof data !== 'object' || data === null || !Array.isArray(data.products)) return null;
		return {
			capturedAt: typeof data.capturedAt === 'string' ? data.capturedAt : new Date().toISOString(),
			companyName: typeof data.companyName === 'string' ? data.companyName : 'SVP',
			products: data.products,
			invoices: Array.isArray(data.invoices) ? data.invoices : [],
			partyBalances: Array.isArray(data.partyBalances) ? data.partyBalances : [],
			stockMovements: Array.isArray(data.stockMovements) ? data.stockMovements : [],
			ledgerEntries: Array.isArray(data.ledgerEntries) ? data.ledgerEntries : []
		} as OfflineFallbackSnapshot;
	});
	return parsed.ok ? parsed.data : null;
}

export function loadEmergencyOfflineBills(): EmergencyOfflineBill[] {
	if (typeof window === 'undefined') return [];
	const parsed = trySync(() => {
		const raw = window.localStorage.getItem(EMERGENCY_BILLS_KEY);
		if (!raw) return [] as EmergencyOfflineBill[];
		const data = JSON.parse(raw);
		return Array.isArray(data) ? (data as EmergencyOfflineBill[]).slice(0, MAX_EMERGENCY_BILLS) : [];
	});
	return parsed.ok ? parsed.data : [];
}

export function appendEmergencyOfflineBill(
	bill: Omit<EmergencyOfflineBill, 'id' | 'createdAt'>,
	now = new Date()
): EmergencyOfflineBill[] {
	const existing = loadEmergencyOfflineBills();
	const entry: EmergencyOfflineBill = {
		id: `EMG-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}-${String(existing.length + 1).padStart(4, '0')}`,
		createdAt: now.toISOString(),
		...bill
	};
	const next = [entry, ...existing].slice(0, MAX_EMERGENCY_BILLS);
	if (typeof window !== 'undefined') {
		trySync(() => {
			window.localStorage.setItem(EMERGENCY_BILLS_KEY, JSON.stringify(next));
		});
	}
	return next;
}

export function clearEmergencyOfflineBills(): void {
	if (typeof window === 'undefined') return;
	trySync(() => {
		window.localStorage.removeItem(EMERGENCY_BILLS_KEY);
	});
}

/**
 * Builds a complete, neat, multi-sheet Excel (.xlsx) fallback workbook covering every
 * business table (Products, Sales Invoices, Creditors & Debtors, Stock Movements,
 * Ledger Entries, and any Emergency Offline Bills captured while SQLite was unavailable).
 */
export function buildFullExcelFallbackWorkbook(
	snapshot: OfflineFallbackSnapshot,
	emergencyBills: EmergencyOfflineBill[] = []
): Uint8Array {
	const store = snapshot.companyName.trim() || 'SVP';
	const productById = new Map(snapshot.products.map((p) => [p.id, p]));
	const partyById = new Map(snapshot.partyBalances.map((b) => [b.party.id, b.party]));

	const totalStockValueMinor = snapshot.products.reduce(
		(sum, p) => sum + p.stockOnHand * p.unitPriceMinor,
		0
	);
	const reversedIds = new Set(
		snapshot.invoices.map((i) => i.reversalOfId).filter((id): id is string => Boolean(id))
	);
	const netSalesMinor = snapshot.invoices
		.filter((i) => i.status === 'posted' && !i.reversalOfId && !reversedIds.has(i.id))
		.reduce((sum, i) => sum + i.grandTotalMinor, 0);

	const sheets: XlsxSheetSpec[] = [
		{
			name: 'Overview',
			headers: ['Field', 'Value'],
			rows: [
				['Business Name', store],
				['Fallback Format', 'Neat Excel (.xlsx) Offline Disaster-Recovery Mirror'],
				['Captured At', formatInvoiceDate(snapshot.capturedAt)],
				['Active Products / SKUs', snapshot.products.length],
				['Total Stock Value (Rs)', minorUnitsToXlsxCell(totalStockValueMinor)],
				['Invoices Recorded', snapshot.invoices.length],
				['Net Posted Sales (Rs)', minorUnitsToXlsxCell(netSalesMinor)],
				['Creditors & Debtors Accounts', snapshot.partyBalances.length],
				['Stock Movement Rows', snapshot.stockMovements.length],
				['Ledger Entries', snapshot.ledgerEntries.length],
				['Emergency Offline Bills Queued', emergencyBills.length]
			]
		},
		{
			name: 'Products & Stock',
			headers: ['SKU', 'Product Name', 'Unit', 'Purchase Price (Rs)', 'Selling Price (Rs)', 'GST %', 'Stock On Hand', 'Reorder Level', 'Stock Value (Rs)'],
			rows: snapshot.products.map((p) => [
				p.sku,
				p.name,
				p.unit,
				minorUnitsToXlsxCell(p.costPriceMinor ?? 0),
				minorUnitsToXlsxCell(p.unitPriceMinor),
				formatTaxRate(p.taxRateBps),
				p.stockOnHand,
				p.reorderLevel,
				minorUnitsToXlsxCell(p.stockOnHand * p.unitPriceMinor)
			])
		},
		{
			name: 'Sales Invoices',
			headers: ['Date', 'Bill No', 'Customer', 'Status', 'Items', 'Taxable (Rs)', 'GST (Rs)', 'Grand Total (Rs)'],
			rows: snapshot.invoices.map((inv) => [
				formatInvoiceDate(inv.createdAt),
				formatInvoiceNumber(inv),
				inv.partyName,
				inv.status.toUpperCase(),
				inv.lines.reduce((s, l) => s + l.quantity, 0),
				minorUnitsToXlsxCell(inv.subtotalMinor),
				minorUnitsToXlsxCell(inv.taxTotalMinor),
				minorUnitsToXlsxCell(inv.grandTotalMinor)
			])
		},
		{
			name: 'Creditors & Debtors',
			headers: ['Party Name', 'Type', 'Contact', 'Opening (Rs)', 'Total Debit (Rs)', 'Total Credit (Rs)', 'Current Balance (Rs)', 'Position'],
			rows: snapshot.partyBalances.map((b) => [
				b.party.name,
				b.party.partyType.toUpperCase(),
				b.party.contact,
				minorUnitsToXlsxCell(b.party.openingBalanceMinor),
				minorUnitsToXlsxCell(b.totalDebitMinor),
				minorUnitsToXlsxCell(b.totalCreditMinor),
				minorUnitsToXlsxCell(b.currentBalanceMinor),
				b.currentBalanceMinor > 0
					? 'RECEIVABLE'
					: b.currentBalanceMinor < 0
						? 'PAYABLE'
						: 'SETTLED'
			])
		},
		{
			name: 'Stock Movements',
			headers: ['Date', 'SKU', 'Product', 'Qty Delta', 'Balance After', 'Reason'],
			rows: snapshot.stockMovements.map((m) => {
				const prod = productById.get(m.productId);
				return [
					formatInvoiceDate(m.createdAt),
					prod?.sku ?? m.productId,
					prod?.name ?? 'Unknown Product',
					m.quantityDelta,
					m.balanceAfter,
					m.reason
				];
			})
		},
		{
			name: 'Ledger Entries',
			headers: ['Date', 'Party', 'Entry Type', 'Reference', 'Debit (Rs)', 'Credit (Rs)', 'Running Balance (Rs)'],
			rows: snapshot.ledgerEntries.map((e) => [
				formatInvoiceDate(e.createdAt),
				partyById.get(e.partyId)?.name ?? e.partyId,
				ledgerRefLabel(e.refType),
				e.refId,
				minorUnitsToXlsxCell(e.debitMinor),
				minorUnitsToXlsxCell(e.creditMinor),
				minorUnitsToXlsxCell(e.runningBalanceMinor)
			])
		}
	];

	if (emergencyBills.length > 0) {
		sheets.push({
			name: 'Emergency Offline Bills',
			headers: ['Fallback Ref', 'Date', 'Customer', 'Phone', 'Tax Mode', 'Items', 'Taxable (Rs)', 'GST (Rs)', 'Total (Rs)', 'Fallback Reason'],
			rows: emergencyBills.map((eb) => [
				eb.id,
				formatInvoiceDate(eb.createdAt),
				eb.customerName,
				eb.customerPhone,
				eb.taxMode,
				eb.itemSummary,
				minorUnitsToXlsxCell(eb.subtotalMinor),
				minorUnitsToXlsxCell(eb.taxMinor),
				minorUnitsToXlsxCell(eb.grandTotalMinor),
				eb.reason
			])
		});
	}

	return buildXlsxWorkbookBytes(sheets);
}
