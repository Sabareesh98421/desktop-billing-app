import type { Invoice, TaxSettings } from '../../domain';
import { trySync } from '../../errors';
import { formatMinorUnits, formatTaxRate } from '../inventory/presentation';
import { buildSvpPdfBadgeOps, renderSvpLogoSvg } from './brand-logo';

export type PrintPaperFormat = 'a4' | 'a5' | 'thermal80' | 'thermal58';
export type BillDocumentKind = 'invoice' | 'estimation';

export interface InvoiceDocumentContext {
	invoice: Invoice;
	taxSettings: TaxSettings;
	customerContact?: string;
	documentKind?: BillDocumentKind;
	validDays?: number;
	footerNote?: string;
}

export function formatInvoiceNumber(
	invoice: Invoice,
	documentKind: BillDocumentKind = 'invoice'
): string {
	if (invoice.displayNumber?.trim()) return invoice.displayNumber.trim();
	const prefix =
		documentKind === 'estimation' ? 'EST' : invoice.reversalOfId ? 'CRN' : 'INV';
	return `${prefix}-${invoice.id.slice(0, 8).toUpperCase()}`;
}

export function formatInvoiceDate(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso.slice(0, 10) || 'Today';
	return new Intl.DateTimeFormat('en-IN', {
		day: '2-digit',
		month: 'short',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit'
	}).format(d);
}

export function escapeHtml(raw: string): string {
	return raw
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

function splitTaxMinor(
	taxTotalMinor: number,
	taxSettings: TaxSettings
): { sgstMinor: number; cgstMinor: number } {
	if (taxTotalMinor === 0) return { sgstMinor: 0, cgstMinor: 0 };
	const sign = taxTotalMinor < 0 ? -1 : 1;
	const absTax = Math.abs(taxTotalMinor);
	const sgstAbs =
		taxSettings.splitMode === 'custom'
			? Math.floor((absTax * taxSettings.sgstShareBps + 5_000) / 10_000)
			: Math.floor(absTax / 2);
	const cgstAbs = absTax - sgstAbs;
	return { sgstMinor: sign * sgstAbs, cgstMinor: sign * cgstAbs };
}

/** Build a crisp plain-text E-Bill suitable for WhatsApp, SMS, or clipboard sharing. */
export function buildEbillText(ctx: InvoiceDocumentContext): string {
	const { invoice, taxSettings, customerContact, documentKind = 'invoice', validDays = 7 } = ctx;
	const isEstimation = documentKind === 'estimation';
	const invNo = formatInvoiceNumber(invoice, documentKind);
	const store = taxSettings.companyName.trim() || 'SVP';
	const docKind = isEstimation
		? 'ESTIMATION BILL / QUOTATION'
		: invoice.reversalOfId
			? 'CREDIT NOTE / REVERSAL'
			: 'E-BILL / TAX INVOICE';
	const { sgstMinor, cgstMinor } = splitTaxMinor(invoice.taxTotalMinor, taxSettings);

	const lines: string[] = [
		`*${store}*`,
		taxSettings.gstin ? `GSTIN: ${taxSettings.gstin}` : '',
		taxSettings.homeState ? `State: ${taxSettings.homeState}` : '',
		'--------------------------------',
		`${docKind}`,
		`${isEstimation ? 'Estimate No' : 'Bill No'}: ${invNo}`,
		`Date: ${formatInvoiceDate(invoice.createdAt)}`,
		`Customer: ${invoice.partyName}${customerContact ? ` (${customerContact})` : ''}`,
		'--------------------------------'
	].filter(Boolean);

	invoice.lines.forEach((line, idx) => {
		lines.push(
			`${idx + 1}. ${line.name} (${line.sku})`,
			`   ${line.quantity} ${line.unit} x Rs.${formatMinorUnits(line.unitPriceMinor)}${line.taxRateBps > 0 ? ` [${formatTaxRate(line.taxRateBps)} GST]` : ''} = Rs.${formatMinorUnits(line.lineTotalMinor)}`
		);
	});

	lines.push('--------------------------------');
	lines.push(`Subtotal: Rs.${formatMinorUnits(invoice.subtotalMinor)}`);
	if (invoice.taxTotalMinor !== 0) {
		lines.push(`SGST: Rs.${formatMinorUnits(sgstMinor)}`);
		lines.push(`CGST: Rs.${formatMinorUnits(cgstMinor)}`);
		lines.push(`Total Tax: Rs.${formatMinorUnits(invoice.taxTotalMinor)}`);
	}
	lines.push(
		`*${isEstimation ? 'ESTIMATED TOTAL' : 'GRAND TOTAL'}: Rs.${formatMinorUnits(invoice.grandTotalMinor)}*`
	);
	lines.push('--------------------------------');
	if (isEstimation) {
		lines.push(`Valid for ${validDays} days. Estimate only — not a Tax Invoice; prices subject to change.`);
	} else {
		lines.push('Thank you for your business!');
	}
	return lines.join('\n');
}

/** Build a WhatsApp share URL (`https://wa.me/...`) with normalized phone number if present. */
export function buildWhatsAppEbillUrl(text: string, phone?: string): string {
	const digits = (phone ?? '').replace(/\D+/g, '');
	const normalized = digits.length === 10 ? `91${digits}` : digits.length >= 11 ? digits : '';
	const encoded = encodeURIComponent(text);
	return normalized ? `https://wa.me/${normalized}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

/** Build a self-contained printable/shareable HTML document for A4, A5, 80mm, or 58mm printers. */
export function buildInvoiceHtmlDocument(
	ctx: InvoiceDocumentContext,
	format: PrintPaperFormat = 'a4'
): string {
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
	const store = taxSettings.companyName.trim() || 'SVP';
	const docTitle = isEstimation
		? 'ESTIMATION BILL / QUOTATION'
		: invoice.reversalOfId
			? 'CREDIT NOTE / INVOICE REVERSAL'
			: invoice.taxTotalMinor !== 0
				? 'TAX INVOICE'
				: 'BILL OF SUPPLY';
	const { sgstMinor, cgstMinor } = splitTaxMinor(invoice.taxTotalMinor, taxSettings);
	const isThermal = format === 'thermal80' || format === 'thermal58';
	const isThermal58 = format === 'thermal58';
	const isA5 = format === 'a5';
	const logoSvg = renderSvpLogoSvg(isThermal58 ? 24 : isThermal ? 30 : isA5 ? 36 : 42);
	const pageSizeCss =
		format === 'thermal58'
			? '58mm auto'
			: format === 'thermal80'
				? '80mm auto'
				: format === 'a5'
					? 'A5 portrait'
					: 'A4 portrait';
	const pageMarginCss = isThermal58 ? '2mm' : isThermal ? '4mm' : isA5 ? '8mm' : '14mm';
	const sheetWidthCss = isThermal58 ? '48mm' : isThermal ? '72mm' : '100%';
	const sheetMaxWidthCss = isThermal58 ? '48mm' : isThermal ? '72mm' : isA5 ? '520px' : '780px';
	const baseFontCss = isThermal58 ? '9.5px' : isThermal ? '11px' : isA5 ? '11.5px' : '13px';

	const rowsHtml = invoice.lines
		.map(
			(line, idx) => `
			<tr>
				${isThermal ? '' : `<td class="num">${idx + 1}</td>`}
				<td>
					<div class="item-name">${escapeHtml(line.name)}</div>
					<div class="item-meta">${escapeHtml(line.sku)}${isThermal ? ` · ${line.quantity} ${escapeHtml(line.unit)} × ₹${formatMinorUnits(line.unitPriceMinor)}` : ''}</div>
				</td>
				${
					isThermal
						? `<td class="num">${formatTaxRate(line.taxRateBps)}</td>`
						: `<td class="num">${line.quantity} ${escapeHtml(line.unit)}</td>
				<td class="num">₹${formatMinorUnits(line.unitPriceMinor)}</td>
				<td class="num">${formatTaxRate(line.taxRateBps)}</td>`
				}
				<td class="num strong">₹${formatMinorUnits(line.lineTotalMinor)}</td>
			</tr>`
		)
		.join('');

	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(docTitle)} ${escapeHtml(invNo)}</title>
<style>
	@page {
		size: ${pageSizeCss};
		margin: ${pageMarginCss};
	}
	* { box-sizing: border-box; }
	body {
		margin: 0;
		padding: ${isThermal ? pageMarginCss : isA5 ? '10px' : '16px'};
		font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
		color: #111827;
		background: #ffffff;
		font-size: ${baseFontCss};
		line-height: 1.4;
	}
	.sheet {
		width: ${sheetWidthCss};
		max-width: ${sheetMaxWidthCss};
		margin: 0 auto;
	}
	.header {
		display: flex;
		flex-direction: ${isThermal ? 'column' : 'row'};
		justify-content: space-between;
		gap: ${isThermal ? '6px' : '16px'};
		border-bottom: 2px solid #00288e;
		padding-bottom: 10px;
		margin-bottom: 12px;
		text-align: ${isThermal ? 'center' : 'left'};
	}
	.brand-row {
		display: flex;
		align-items: center;
		justify-content: ${isThermal ? 'center' : 'flex-start'};
		gap: ${isThermal ? '6px' : '10px'};
	}
	.store-name { font-size: ${isThermal ? '15px' : '20px'}; font-weight: 700; color: #00288e; margin: 0; }
	.doc-kind { font-size: ${isThermal ? '11px' : '12px'}; font-weight: 700; letter-spacing: 0.06em; color: #374151; text-transform: uppercase; }
	.meta { color: #4b5563; font-size: ${isThermal ? '10px' : '12px'}; }
	.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-variant-numeric: tabular-nums; }
	.party-box {
		display: flex;
		flex-direction: ${isThermal ? 'column' : 'row'};
		justify-content: space-between;
		gap: 8px;
		background: #f8f7fc;
		border: 1px solid #d1d5db;
		border-radius: 4px;
		padding: 8px 10px;
		margin-bottom: 12px;
	}
	table { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
	th, td { padding: ${isThermal ? '5px 3px' : '8px 6px'}; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
	th { background: #f3f4f6; font-size: ${isThermal ? '10px' : '11px'}; text-transform: uppercase; letter-spacing: 0.03em; color: #374151; text-align: left; }
	.num { text-align: right; white-space: nowrap; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-variant-numeric: tabular-nums; }
	.strong { font-weight: 600; }
	.item-name { font-weight: 600; color: #111827; }
	.item-meta { font-size: ${isThermal ? '9.5px' : '11px'}; color: #6b7280; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
	.totals {
		margin-left: auto;
		width: ${isThermal ? '100%' : '280px'};
		border: 1px solid #d1d5db;
		border-radius: 4px;
		padding: 8px 10px;
	}
	.tot-row { display: flex; justify-content: space-between; padding: 3px 0; }
	.tot-grand {
		border-top: 2px solid #00288e;
		margin-top: 6px;
		padding-top: 6px;
		font-size: ${isThermal ? '13px' : '15px'};
		font-weight: 700;
		color: #00288e;
	}
	.footer {
		margin-top: 16px;
		padding-top: 8px;
		border-top: 1px dashed #d1d5db;
		text-align: center;
		font-size: ${isThermal ? '10px' : '11px'};
		color: #6b7280;
	}
	@media print {
		body { padding: 0; }
	}
</style>
</head>
<body>
<div class="sheet" data-paper-format="${format}">
	<div class="header">
		<div class="brand-row">
			${logoSvg}
			<div>
				<h1 class="store-name">${escapeHtml(store)}</h1>
				${taxSettings.gstin ? `<div class="meta mono">GSTIN: ${escapeHtml(taxSettings.gstin)}</div>` : ''}
				${taxSettings.homeState ? `<div class="meta">${escapeHtml(taxSettings.homeState)}</div>` : ''}
			</div>
		</div>
		<div style="text-align:${isThermal ? 'center' : 'right'}">
			<div class="doc-kind">${escapeHtml(docTitle)}</div>
			<div class="meta mono">No: ${escapeHtml(invNo)}</div>
			<div class="meta mono">Date: ${escapeHtml(formatInvoiceDate(invoice.createdAt))}</div>
		</div>
	</div>

	<div class="party-box">
		<div>
			<div class="meta">${isEstimation ? 'Prepared For' : 'Billed To'}</div>
			<div class="strong">${escapeHtml(invoice.partyName)}</div>
			${customerContact ? `<div class="meta mono">${escapeHtml(customerContact)}</div>` : ''}
		</div>
		<div style="text-align:${isThermal ? 'left' : 'right'}">
			<div class="meta">${isEstimation ? 'Validity' : 'Status'}</div>
			<div class="strong">${isEstimation ? `ESTIMATE (${validDays} DAYS)` : escapeHtml(invoice.status.toUpperCase())}</div>
		</div>
	</div>

	<table>
		<thead>
			<tr>
				${isThermal ? '' : '<th style="width:28px" class="num">#</th>'}
				<th>Item</th>
				${
					isThermal
						? '<th class="num">GST</th>'
						: '<th class="num">Qty</th><th class="num">Rate</th><th class="num">GST</th>'
				}
				<th class="num">Amount</th>
			</tr>
		</thead>
		<tbody>
			${rowsHtml}
		</tbody>
	</table>

	<div class="totals">
		<div class="tot-row">
			<span>Taxable Subtotal</span>
			<span class="mono">₹${formatMinorUnits(invoice.subtotalMinor)}</span>
		</div>
		${
			invoice.taxTotalMinor !== 0
				? `<div class="tot-row">
			<span>SGST</span>
			<span class="mono">₹${formatMinorUnits(sgstMinor)}</span>
		</div>
		<div class="tot-row">
			<span>CGST</span>
			<span class="mono">₹${formatMinorUnits(cgstMinor)}</span>
		</div>`
				: `<div class="tot-row">
			<span>Tax</span>
			<span class="mono">₹0.00 (Non-GST)</span>
		</div>`
		}
		<div class="tot-row tot-grand">
			<span>Grand Total</span>
			<span class="mono">₹${formatMinorUnits(invoice.grandTotalMinor)}</span>
		</div>
	</div>

	<div class="footer">
		${
			isEstimation
				? `<div>Estimate only — not a Tax Invoice. Valid for ${validDays} days; prices &amp; stock subject to confirmation.</div>`
				: `<div>Computer-generated ${invoice.reversalOfId ? 'credit note' : 'invoice'} · No signature required.</div>`
		}
		${footerNote?.trim() ? `<div>${escapeHtml(footerNote.trim())}</div>` : ''}
		<div>Thank you for your business!</div>
	</div>
</div>
</body>
</html>`;
}

function pdfSafeAscii(raw: string): string {
	return raw
		.replace(/₹/g, 'Rs.')
		.replace(/[—–]/g, '-')
		.replace(/[^\x20-\x7e]/g, ' ')
		.replace(/\\/g, '\\\\')
		.replace(/\(/g, '\\(')
		.replace(/\)/g, '\\)');
}

function truncateText(s: string, maxLen: number): string {
	return s.length <= maxLen ? s : `${s.slice(0, Math.max(1, maxLen - 3))}...`;
}

/**
 * Pure offline PDF 1.4 generator for GST Tax Invoices / Bills of Supply / Credit Notes.
 * Produces a standards-compliant multi-page PDF without any external service or cloud dependency.
 */
export function buildInvoicePdfBytes(ctx: InvoiceDocumentContext): Uint8Array {
	const { invoice, taxSettings, customerContact, documentKind = 'invoice', validDays = 7 } = ctx;
	const isEstimation = documentKind === 'estimation';
	const invNo = formatInvoiceNumber(invoice, documentKind);
	const store = taxSettings.companyName.trim() || 'SVP';
	const docTitle = isEstimation
		? 'ESTIMATION BILL / QUOTATION'
		: invoice.reversalOfId
			? 'CREDIT NOTE / INVOICE REVERSAL'
			: invoice.taxTotalMinor !== 0
				? 'TAX INVOICE'
				: 'BILL OF SUPPLY';
	const { sgstMinor, cgstMinor } = splitTaxMinor(invoice.taxTotalMinor, taxSettings);

	// A4 page dimensions in PDF points (595 x 842)
	const pagesOps: string[][] = [];
	let ops: string[] = [];
	let y = 800;

	const drawText = (
		text: string,
		x: number,
		yPos: number,
		size = 10,
		font: 'F1' | 'F2' | 'F3' = 'F1'
	) => {
		ops.push(`BT /${font} ${size} Tf 1 0 0 1 ${x} ${yPos} Tm (${pdfSafeAscii(text)}) Tj ET`);
	};

	const drawRightText = (
		text: string,
		rightX: number,
		yPos: number,
		size = 10,
		font: 'F1' | 'F2' | 'F3' = 'F3'
	) => {
		const safe = pdfSafeAscii(text);
		const charWidth = font === 'F3' ? size * 0.6 : size * 0.52;
		const x = Math.max(40, Math.round(rightX - safe.length * charWidth));
		ops.push(`BT /${font} ${size} Tf 1 0 0 1 ${x} ${yPos} Tm (${safe}) Tj ET`);
	};

	const drawRule = (yPos: number, width = 0.7) => {
		ops.push(`${width} w 40 ${yPos} m 555 ${yPos} l S`);
	};

	const startNewPage = (continued: boolean) => {
		ops = [];
		y = 800;
		ops.push(...buildSvpPdfBadgeOps(40, y - 10));
		drawText(truncateText(store, 38), 94, y, 16, 'F2');
		drawRightText(continued ? `${docTitle} (Cont.)` : docTitle, 555, y, 11, 'F2');
		y -= 16;
		if (taxSettings.gstin) {
			drawText(`GSTIN: ${taxSettings.gstin}`, 94, y, 9, 'F3');
		}
		drawRightText(`Bill No: ${invNo}`, 555, y, 9, 'F3');
		y -= 13;
		if (taxSettings.homeState) {
			drawText(taxSettings.homeState, 94, y, 9, 'F1');
		}
		drawRightText(`Date: ${formatInvoiceDate(invoice.createdAt)}`, 555, y, 9, 'F3');
		y -= 10;
		drawRule(y, 1.4);
		y -= 18;

		if (!continued) {
			drawText(isEstimation ? 'Prepared For:' : 'Billed To:', 40, y, 9, 'F2');
			drawText(truncateText(invoice.partyName, 55), 104, y, 10, 'F1');
			drawRightText(
				isEstimation ? `Valid: ${validDays} days` : `Status: ${invoice.status.toUpperCase()}`,
				555,
				y,
				9,
				'F2'
			);
			y -= 14;
			if (customerContact) {
				drawText(`Phone: ${customerContact}`, 104, y, 9, 'F3');
				y -= 14;
			}
			y -= 6;
		}

		// Table header
		drawRule(y + 12, 0.8);
		drawText('#', 42, y, 9, 'F2');
		drawText('Item / SKU', 64, y, 9, 'F2');
		drawRightText('Qty', 330, y, 9, 'F2');
		drawRightText('Rate', 410, y, 9, 'F2');
		drawRightText('GST', 462, y, 9, 'F2');
		drawRightText('Amount', 553, y, 9, 'F2');
		y -= 6;
		drawRule(y, 0.8);
		y -= 16;
		pagesOps.push(ops);
	};

	startNewPage(false);

	invoice.lines.forEach((line, idx) => {
		if (y < 140) {
			startNewPage(true);
		}
		drawText(String(idx + 1), 42, y, 9, 'F3');
		drawText(truncateText(line.name, 40), 64, y, 9.5, 'F2');
		drawRightText(`${line.quantity} ${truncateText(line.unit, 6)}`, 330, y, 9, 'F3');
		drawRightText(`Rs.${formatMinorUnits(line.unitPriceMinor)}`, 410, y, 9, 'F3');
		drawRightText(formatTaxRate(line.taxRateBps), 462, y, 9, 'F3');
		drawRightText(`Rs.${formatMinorUnits(line.lineTotalMinor)}`, 553, y, 9, 'F3');
		y -= 12;
		drawText(`SKU: ${line.sku}`, 64, y, 8, 'F3');
		y -= 14;
	});

	if (y < 130) {
		startNewPage(true);
	}

	drawRule(y + 6, 0.8);
	y -= 12;
	drawText('Taxable Subtotal', 360, y, 9.5, 'F1');
	drawRightText(`Rs.${formatMinorUnits(invoice.subtotalMinor)}`, 553, y, 9.5, 'F3');
	y -= 15;

	if (invoice.taxTotalMinor !== 0) {
		drawText('SGST', 360, y, 9.5, 'F1');
		drawRightText(`Rs.${formatMinorUnits(sgstMinor)}`, 553, y, 9.5, 'F3');
		y -= 15;
		drawText('CGST', 360, y, 9.5, 'F1');
		drawRightText(`Rs.${formatMinorUnits(cgstMinor)}`, 553, y, 9.5, 'F3');
		y -= 15;
	} else {
		drawText('Tax (Non-GST)', 360, y, 9.5, 'F1');
		drawRightText('Rs.0.00', 553, y, 9.5, 'F3');
		y -= 15;
	}

	drawRule(y + 8, 1.2);
	y -= 6;
	drawText('GRAND TOTAL', 360, y, 11, 'F2');
	drawRightText(`Rs.${formatMinorUnits(invoice.grandTotalMinor)}`, 553, y, 11, 'F2');

	// Footer
	drawRule(58, 0.5);
	drawText(
		isEstimation
			? `Estimate only - not a Tax Invoice. Valid for ${validDays} days; prices subject to change.`
			: 'Computer-generated invoice. Thank you for your business!',
		40,
		44,
		8.5,
		'F1'
	);

	// Assemble PDF 1.4 objects
	// 1: Catalog, 2: Pages, 3: Helvetica, 4: Helvetica-Bold, 5: Courier
	const objects: string[] = [
		'1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
		'', // placeholder for Pages object 2
		'3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
		'4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
		'5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n'
	];

	const pageIds: number[] = [];
	for (const pageStreamOps of pagesOps) {
		const pageObjId = objects.length + 1;
		const contentObjId = objects.length + 2;
		const stream = pageStreamOps.join('\n');
		pageIds.push(pageObjId);
		objects.push(
			`${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
		);
		objects.push(
			`${contentObjId} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`
		);
	}

	objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>\nendobj\n`;

	let pdf = '%PDF-1.4\n';
	const offsets: number[] = [0];
	for (const obj of objects) {
		offsets.push(pdf.length);
		pdf += obj;
	}
	const xrefPos = pdf.length;
	pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (let i = 1; i < offsets.length; i++) {
		pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
	}
	pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
	return new TextEncoder().encode(pdf);
}

/** Print raw HTML cleanly via an isolated hidden iframe (no app chrome printed). */
export function printHtmlDocument(html: string): boolean {
	if (typeof document === 'undefined') return false;
	const res = trySync(() => {
		const iframe = document.createElement('iframe');
		iframe.setAttribute('aria-hidden', 'true');
		iframe.style.position = 'fixed';
		iframe.style.right = '0';
		iframe.style.bottom = '0';
		iframe.style.width = '0';
		iframe.style.height = '0';
		iframe.style.border = '0';
		document.body.appendChild(iframe);

		const doc = iframe.contentDocument;
		const win = iframe.contentWindow;
		if (!doc || !win) {
			iframe.remove();
			throw new Error('Print frame unavailable');
		}
		doc.open();
		doc.write(html);
		doc.close();

		const cleanup = () => {
			setTimeout(() => iframe.remove(), 1500);
		};
		win.addEventListener('afterprint', cleanup, { once: true });
		setTimeout(() => {
			win.focus();
			win.print();
			cleanup();
		}, 120);
		return true;
	});
	return res.ok && res.data;
}

/** Print an invoice cleanly via an isolated hidden iframe (no app chrome printed). */
export function printInvoiceDocument(
	ctx: InvoiceDocumentContext,
	format: PrintPaperFormat = 'a4'
): boolean {
	return printHtmlDocument(buildInvoiceHtmlDocument(ctx, format));
}

/** Trigger a browser/webview file download from raw bytes or string content. */
export function downloadBlobFile(
	bytes: Uint8Array | string,
	filename: string,
	mimeType: string
): boolean {
	if (typeof document === 'undefined' || typeof URL === 'undefined') return false;
	const res = trySync(() => {
		const part = typeof bytes === 'string' ? bytes : new Uint8Array(bytes);
		const blob = new Blob([part], { type: mimeType });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = filename;
		document.body.appendChild(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(url), 5000);
		return true;
	});
	return res.ok && res.data;
}
