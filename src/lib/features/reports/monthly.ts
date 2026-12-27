import type { Invoice, MinorUnits, Product, StockMovement } from '../../domain';
import {
	escapeHtml,
	formatInvoiceDate,
	formatInvoiceNumber,
	printHtmlDocument,
	renderSvpLogoSvg
} from '../billing';
import { formatMinorUnits } from '../inventory/presentation';

export type MonthlyReportOption = 'sales' | 'purchase' | 'combined';

export interface MonthlySaleRow {
	id: string;
	billNo: string;
	dateIso: string;
	partyName: string;
	itemCount: number;
	subtotalMinor: MinorUnits;
	taxMinor: MinorUnits;
	totalMinor: MinorUnits;
}

export interface MonthlyPurchaseRow {
	id: string;
	dateIso: string;
	productId: string;
	sku: string;
	name: string;
	unit: string;
	quantity: number;
	unitPriceMinor: MinorUnits;
	totalMinor: MinorUnits;
	reason: string;
}

export interface MonthlyCombinedRow {
	id: string;
	kind: 'sale' | 'purchase';
	dateIso: string;
	reference: string;
	partyOrItem: string;
	quantityLabel: string;
	subtotalMinor: MinorUnits;
	taxMinor: MinorUnits;
	amountMinor: MinorUnits;
}

export interface MonthSummaryPoint {
	monthKey: string;
	label: string;
	salesMinor: MinorUnits;
	purchaseMinor: MinorUnits;
	netMinor: MinorUnits;
	salesCount: number;
	purchaseCount: number;
}

export interface MonthlyReportData {
	monthKey: string;
	monthLabel: string;
	salesCount: number;
	salesTaxableMinor: MinorUnits;
	salesTaxMinor: MinorUnits;
	salesTotalMinor: MinorUnits;
	salesRows: MonthlySaleRow[];
	purchaseCount: number;
	purchaseUnits: number;
	purchaseTotalMinor: MinorUnits;
	purchaseRows: MonthlyPurchaseRow[];
	netCashflowMinor: MinorUnits;
	combinedRows: MonthlyCombinedRow[];
	sixMonthSeries: MonthSummaryPoint[];
}

export function toMonthKey(date: Date): string {
	const y = date.getFullYear();
	const m = String(date.getMonth() + 1).padStart(2, '0');
	return `${y}-${m}`;
}

export function parseMonthKey(monthKey: string, fallback = new Date()): { year: number; month: number } {
	const match = /^(\d{4})-(\d{2})$/.exec(monthKey.trim());
	if (!match) return { year: fallback.getFullYear(), month: fallback.getMonth() + 1 };
	const year = Number(match[1]);
	const month = Number(match[2]);
	if (month < 1 || month > 12) return { year: fallback.getFullYear(), month: fallback.getMonth() + 1 };
	return { year, month };
}

export function formatMonthLabel(monthKey: string, short = false): string {
	const { year, month } = parseMonthKey(monthKey);
	const d = new Date(year, month - 1, 1);
	return new Intl.DateTimeFormat('en-IN', {
		month: short ? 'short' : 'long',
		year: 'numeric'
	}).format(d);
}

export function recentMonthKeys(now = new Date(), count = 6): string[] {
	const keys: string[] = [];
	for (let i = 0; i < count; i++) {
		const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
		keys.push(toMonthKey(d));
	}
	return keys;
}

function isoToMonthKey(iso: string): string | null {
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) {
		const prefix = iso.slice(0, 7);
		return /^\d{4}-\d{2}$/.test(prefix) ? prefix : null;
	}
	return toMonthKey(parsed);
}

function isPurchaseMovement(m: StockMovement): boolean {
	if (m.quantityDelta <= 0) return false;
	const reason = m.reason.trim().toLowerCase();
	if (reason === 'invoice reversal') return false;
	return true;
}

/**
 * Compute monthly Sales, Purchase, and Combined reports using exact integer minor units.
 * - Sales: posted, non-reversed invoices in the selected month.
 * - Purchases: positive stock receipts excluding invoice reversals, valued at product unit price.
 * - Combined: side-by-side summary, 6-month trend, and chronological unified ledger.
 */
export function computeMonthlyReport(
	rawProducts: Product[],
	rawInvoices: Invoice[],
	rawMovements: StockMovement[],
	monthKey: string,
	now = new Date()
): MonthlyReportData {
	const { year, month } = parseMonthKey(monthKey, now);
	const normalizedKey = `${year}-${String(month).padStart(2, '0')}`;

	const products = rawProducts.filter((p) => !p.deletedAt);
	const productById = new Map(products.map((p) => [p.id, p]));
	const invoices = rawInvoices.filter((inv) => !inv.deletedAt);

	const reversedIds = new Set(
		invoices.map((i) => i.reversalOfId).filter((id): id is string => Boolean(id))
	);
	const netInvoices = invoices.filter(
		(inv) => inv.status === 'posted' && !inv.reversalOfId && !reversedIds.has(inv.id)
	);

	// 6-month trailing window ending at selected month
	const windowKeys: string[] = [];
	for (let offset = 5; offset >= 0; offset--) {
		const d = new Date(year, month - 1 - offset, 1);
		windowKeys.push(toMonthKey(d));
	}
	const buckets = new Map<
		string,
		{ salesMinor: number; purchaseMinor: number; salesCount: number; purchaseCount: number }
	>();
	for (const key of windowKeys) {
		buckets.set(key, { salesMinor: 0, purchaseMinor: 0, salesCount: 0, purchaseCount: 0 });
	}

	const salesRows: MonthlySaleRow[] = [];
	let salesTaxableMinor = 0;
	let salesTaxMinor = 0;
	let salesTotalMinor = 0;

	for (const inv of netInvoices) {
		const invMonth = isoToMonthKey(inv.createdAt);
		if (!invMonth) continue;
		const b = buckets.get(invMonth);
		if (b) {
			b.salesMinor += inv.grandTotalMinor;
			b.salesCount += 1;
		}
		if (invMonth !== normalizedKey) continue;

		salesTaxableMinor += inv.subtotalMinor;
		salesTaxMinor += inv.taxTotalMinor;
		salesTotalMinor += inv.grandTotalMinor;
		salesRows.push({
			id: inv.id,
			billNo: formatInvoiceNumber(inv),
			dateIso: inv.createdAt,
			partyName: inv.partyName,
			itemCount: inv.lines.reduce((s, l) => s + l.quantity, 0),
			subtotalMinor: inv.subtotalMinor,
			taxMinor: inv.taxTotalMinor,
			totalMinor: inv.grandTotalMinor
		});
	}

	const purchaseRows: MonthlyPurchaseRow[] = [];
	let purchaseUnits = 0;
	let purchaseTotalMinor = 0;

	for (const mov of rawMovements) {
		if (!isPurchaseMovement(mov)) continue;
		const product = productById.get(mov.productId);
		if (!product) continue;
		const movMonth = isoToMonthKey(mov.createdAt);
		if (!movMonth) continue;

		const totalMinor = mov.quantityDelta * product.unitPriceMinor;
		const b = buckets.get(movMonth);
		if (b) {
			b.purchaseMinor += totalMinor;
			b.purchaseCount += 1;
		}
		if (movMonth !== normalizedKey) continue;

		purchaseUnits += mov.quantityDelta;
		purchaseTotalMinor += totalMinor;
		purchaseRows.push({
			id: mov.id,
			dateIso: mov.createdAt,
			productId: product.id,
			sku: product.sku,
			name: product.name,
			unit: product.unit,
			quantity: mov.quantityDelta,
			unitPriceMinor: product.unitPriceMinor,
			totalMinor,
			reason: mov.reason
		});
	}

	salesRows.sort((a, b) => b.dateIso.localeCompare(a.dateIso));
	purchaseRows.sort((a, b) => b.dateIso.localeCompare(a.dateIso));

	const combinedRows: MonthlyCombinedRow[] = [
		...salesRows.map((s) => ({
			id: `sale-${s.id}`,
			kind: 'sale' as const,
			dateIso: s.dateIso,
			reference: s.billNo,
			partyOrItem: s.partyName,
			quantityLabel: `${s.itemCount} items`,
			subtotalMinor: s.subtotalMinor,
			taxMinor: s.taxMinor,
			amountMinor: s.totalMinor
		})),
		...purchaseRows.map((p) => ({
			id: `purchase-${p.id}`,
			kind: 'purchase' as const,
			dateIso: p.dateIso,
			reference: p.sku,
			partyOrItem: `${p.name} (${p.reason})`,
			quantityLabel: `+${p.quantity} ${p.unit}`,
			subtotalMinor: p.totalMinor,
			taxMinor: 0,
			amountMinor: p.totalMinor
		}))
	].sort((a, b) => b.dateIso.localeCompare(a.dateIso));

	const sixMonthSeries: MonthSummaryPoint[] = windowKeys.map((key) => {
		const b = buckets.get(key)!;
		return {
			monthKey: key,
			label: formatMonthLabel(key, true),
			salesMinor: b.salesMinor,
			purchaseMinor: b.purchaseMinor,
			netMinor: b.salesMinor - b.purchaseMinor,
			salesCount: b.salesCount,
			purchaseCount: b.purchaseCount
		};
	});

	return {
		monthKey: normalizedKey,
		monthLabel: formatMonthLabel(normalizedKey, false),
		salesCount: salesRows.length,
		salesTaxableMinor,
		salesTaxMinor,
		salesTotalMinor,
		salesRows,
		purchaseCount: purchaseRows.length,
		purchaseUnits,
		purchaseTotalMinor,
		purchaseRows,
		netCashflowMinor: salesTotalMinor - purchaseTotalMinor,
		combinedRows,
		sixMonthSeries
	};
}

function csvCell(raw: string | number): string {
	let s = String(raw);
	if (/^[=+\-@\t\r]/.test(s)) {
		s = `'${s}`;
	}
	if (/[",\r\n]/.test(s)) {
		return `"${s.replace(/"/g, '""')}"`;
	}
	return s;
}

export function buildMonthlyReportCsv(
	report: MonthlyReportData,
	option: MonthlyReportOption
): string {
	const rows: Array<Array<string | number>> = [];

	if (option === 'sales') {
		rows.push(['Month', 'Date', 'Bill No', 'Customer', 'Items', 'Taxable (Rs)', 'GST (Rs)', 'Grand Total (Rs)']);
		for (const r of report.salesRows) {
			rows.push([
				report.monthKey,
				formatInvoiceDate(r.dateIso),
				r.billNo,
				r.partyName,
				r.itemCount,
				formatMinorUnits(r.subtotalMinor),
				formatMinorUnits(r.taxMinor),
				formatMinorUnits(r.totalMinor)
			]);
		}
		rows.push([
			report.monthKey,
			'TOTAL',
			`${report.salesCount} bills`,
			'',
			'',
			formatMinorUnits(report.salesTaxableMinor),
			formatMinorUnits(report.salesTaxMinor),
			formatMinorUnits(report.salesTotalMinor)
		]);
	} else if (option === 'purchase') {
		rows.push(['Month', 'Date', 'SKU', 'Product', 'Qty', 'Unit', 'Unit Rate (Rs)', 'Total (Rs)', 'Source / Reason']);
		for (const r of report.purchaseRows) {
			rows.push([
				report.monthKey,
				formatInvoiceDate(r.dateIso),
				r.sku,
				r.name,
				r.quantity,
				r.unit,
				formatMinorUnits(r.unitPriceMinor),
				formatMinorUnits(r.totalMinor),
				r.reason
			]);
		}
		rows.push([
			report.monthKey,
			'TOTAL',
			`${report.purchaseCount} receipts`,
			'',
			report.purchaseUnits,
			'',
			'',
			formatMinorUnits(report.purchaseTotalMinor),
			''
		]);
	} else {
		rows.push(['Month', 'Type', 'Date', 'Reference', 'Customer / Item', 'Quantity', 'Taxable (Rs)', 'GST (Rs)', 'Amount (Rs)']);
		for (const r of report.combinedRows) {
			rows.push([
				report.monthKey,
				r.kind === 'sale' ? 'SALE' : 'PURCHASE',
				formatInvoiceDate(r.dateIso),
				r.reference,
				r.partyOrItem,
				r.quantityLabel,
				formatMinorUnits(r.subtotalMinor),
				formatMinorUnits(r.taxMinor),
				formatMinorUnits(r.amountMinor)
			]);
		}
		rows.push([
			report.monthKey,
			'SUMMARY',
			'',
			'Sales Total',
			`${report.salesCount} bills`,
			'',
			formatMinorUnits(report.salesTaxableMinor),
			formatMinorUnits(report.salesTaxMinor),
			formatMinorUnits(report.salesTotalMinor)
		]);
		rows.push([
			report.monthKey,
			'SUMMARY',
			'',
			'Purchase Total',
			`${report.purchaseCount} receipts`,
			`${report.purchaseUnits} units`,
			'',
			'',
			formatMinorUnits(report.purchaseTotalMinor)
		]);
		rows.push([
			report.monthKey,
			'SUMMARY',
			'',
			'Net Flow (Sales - Purchases)',
			'',
			'',
			'',
			'',
			formatMinorUnits(report.netCashflowMinor)
		]);
	}

	return rows.map((line) => line.map(csvCell).join(',')).join('\n');
}

export function buildMonthlyReportHtml(
	report: MonthlyReportData,
	option: MonthlyReportOption,
	companyName: string
): string {
	const store = companyName.trim() || 'SVP';
	const logoSvg = renderSvpLogoSvg(36);
	const reportTitle =
		option === 'sales'
			? 'MONTHLY SALES REPORT'
			: option === 'purchase'
				? 'MONTHLY PURCHASE REPORT'
				: 'MONTHLY COMBINED REPORT (SALES & PURCHASES)';

	let tableHead = '';
	let tableBody = '';

	if (option === 'sales') {
		tableHead = '<tr><th>Date</th><th>Bill No</th><th>Customer</th><th class="num">Items</th><th class="num">Taxable</th><th class="num">GST</th><th class="num">Total</th></tr>';
		tableBody =
			report.salesRows.length === 0
				? '<tr><td colspan="7" class="empty">No sales posted in this month.</td></tr>'
				: report.salesRows
						.map(
							(r) => `<tr>
					<td class="mono">${escapeHtml(formatInvoiceDate(r.dateIso))}</td>
					<td class="mono">${escapeHtml(r.billNo)}</td>
					<td>${escapeHtml(r.partyName)}</td>
					<td class="num">${r.itemCount}</td>
					<td class="num">₹${formatMinorUnits(r.subtotalMinor)}</td>
					<td class="num">₹${formatMinorUnits(r.taxMinor)}</td>
					<td class="num strong">₹${formatMinorUnits(r.totalMinor)}</td>
				</tr>`
						)
						.join('');
	} else if (option === 'purchase') {
		tableHead = '<tr><th>Date</th><th>SKU</th><th>Product</th><th>Reason</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Total</th></tr>';
		tableBody =
			report.purchaseRows.length === 0
				? '<tr><td colspan="7" class="empty">No stock purchases recorded in this month.</td></tr>'
				: report.purchaseRows
						.map(
							(r) => `<tr>
					<td class="mono">${escapeHtml(formatInvoiceDate(r.dateIso))}</td>
					<td class="mono">${escapeHtml(r.sku)}</td>
					<td>${escapeHtml(r.name)}</td>
					<td>${escapeHtml(r.reason)}</td>
					<td class="num">+${r.quantity} ${escapeHtml(r.unit)}</td>
					<td class="num">₹${formatMinorUnits(r.unitPriceMinor)}</td>
					<td class="num strong">₹${formatMinorUnits(r.totalMinor)}</td>
				</tr>`
						)
						.join('');
	} else {
		tableHead = '<tr><th>Type</th><th>Date</th><th>Ref</th><th>Customer / Product</th><th class="num">Qty</th><th class="num">GST</th><th class="num">Amount</th></tr>';
		tableBody =
			report.combinedRows.length === 0
				? '<tr><td colspan="7" class="empty">No sales or purchases recorded in this month.</td></tr>'
				: report.combinedRows
						.map(
							(r) => `<tr>
					<td><span class="tag ${r.kind}">${r.kind === 'sale' ? 'SALE' : 'PURCHASE'}</span></td>
					<td class="mono">${escapeHtml(formatInvoiceDate(r.dateIso))}</td>
					<td class="mono">${escapeHtml(r.reference)}</td>
					<td>${escapeHtml(r.partyOrItem)}</td>
					<td class="num">${escapeHtml(r.quantityLabel)}</td>
					<td class="num">₹${formatMinorUnits(r.taxMinor)}</td>
					<td class="num strong">₹${formatMinorUnits(r.amountMinor)}</td>
				</tr>`
						)
						.join('');
	}

	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(reportTitle)} - ${escapeHtml(report.monthLabel)}</title>
<style>
	@page { size: A4 portrait; margin: 14mm; }
	* { box-sizing: border-box; }
	body { margin: 0; padding: 16px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #111827; font-size: 12px; }
	.header { display: flex; justify-content: space-between; border-bottom: 2px solid #00288e; padding-bottom: 10px; margin-bottom: 14px; }
	h1 { margin: 0; font-size: 18px; color: #00288e; }
	.subtitle { font-size: 11px; font-weight: 700; color: #374151; letter-spacing: 0.05em; }
	.summary { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 14px; }
	.card { border: 1px solid #d1d5db; border-radius: 4px; padding: 8px 10px; background: #f8f7fc; }
	.label { font-size: 10px; text-transform: uppercase; color: #6b7280; font-weight: 600; }
	.val { font-size: 15px; font-weight: 700; font-family: ui-monospace, Menlo, Consolas, monospace; margin-top: 2px; }
	table { width: 100%; border-collapse: collapse; }
	th, td { padding: 6px; border-bottom: 1px solid #e5e7eb; text-align: left; }
	th { background: #f3f4f6; font-size: 10px; text-transform: uppercase; color: #374151; }
	.num { text-align: right; white-space: nowrap; font-family: ui-monospace, Menlo, Consolas, monospace; }
	.mono { font-family: ui-monospace, Menlo, Consolas, monospace; white-space: nowrap; }
	.strong { font-weight: 600; }
	.empty { text-align: center; color: #6b7280; padding: 18px; }
	.tag { display: inline-block; padding: 2px 6px; border-radius: 3px; font-size: 10px; font-weight: 700; }
	.tag.sale { background: #dcfce7; color: #166534; }
	.tag.purchase { background: #dbeafe; color: #1e40af; }
</style>
</head>
<body>
	<div class="header">
		<div style="display:flex;align-items:center;gap:10px">
			${logoSvg}
			<div>
				<h1>${escapeHtml(store)}</h1>
				<div class="subtitle">${escapeHtml(reportTitle)}</div>
			</div>
		</div>
		<div style="text-align:right">
			<div class="strong">${escapeHtml(report.monthLabel)}</div>
			<div class="mono">Month Key: ${escapeHtml(report.monthKey)}</div>
		</div>
	</div>
	<div class="summary">
		${
			option === 'sales'
				? `<div class="card"><div class="label">Monthly Sales</div><div class="val">₹${formatMinorUnits(report.salesTotalMinor)}</div></div>
				   <div class="card"><div class="label">Taxable Subtotal</div><div class="val">₹${formatMinorUnits(report.salesTaxableMinor)}</div></div>
				   <div class="card"><div class="label">GST Collected</div><div class="val">₹${formatMinorUnits(report.salesTaxMinor)}</div></div>`
				: option === 'purchase'
					? `<div class="card"><div class="label">Monthly Purchases</div><div class="val">₹${formatMinorUnits(report.purchaseTotalMinor)}</div></div>
					   <div class="card"><div class="label">Receipts Logged</div><div class="val">${report.purchaseCount}</div></div>
					   <div class="card"><div class="label">Units Purchased</div><div class="val">${report.purchaseUnits}</div></div>`
					: `<div class="card"><div class="label">Monthly Sales</div><div class="val">₹${formatMinorUnits(report.salesTotalMinor)}</div></div>
					   <div class="card"><div class="label">Monthly Purchases</div><div class="val">₹${formatMinorUnits(report.purchaseTotalMinor)}</div></div>
					   <div class="card"><div class="label">Net Flow (Sales - Purchases)</div><div class="val">${report.netCashflowMinor < 0 ? '-' : ''}₹${formatMinorUnits(Math.abs(report.netCashflowMinor))}</div></div>`
		}
	</div>
	<table>
		<thead>${tableHead}</thead>
		<tbody>${tableBody}</tbody>
	</table>
</body>
</html>`;
}

export function printMonthlyReport(
	report: MonthlyReportData,
	option: MonthlyReportOption,
	companyName: string
): boolean {
	return printHtmlDocument(buildMonthlyReportHtml(report, option, companyName));
}
