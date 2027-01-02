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

	const shopAddress = (taxSettings.address ?? '').trim();
	const shopPhone = (taxSettings.phone ?? '').trim();
	const lines: string[] = [
		`*${store}*`,
		shopAddress,
		shopPhone ? `Ph: ${shopPhone}` : '',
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
	const shopAddress = (taxSettings.address ?? '').trim();
	const shopPhone = (taxSettings.phone ?? '').trim();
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
		gap: ${isThermal ? '6px' : isA5 ? '10px' : '16px'};
		border-bottom: 2px solid #00288e;
		padding-bottom: ${isA5 ? '7px' : '10px'};
		margin-bottom: ${isA5 ? '8px' : '12px'};
		text-align: ${isThermal ? 'center' : 'left'};
	}
	.brand-row {
		display: flex;
		align-items: center;
		justify-content: ${isThermal ? 'center' : 'flex-start'};
		gap: ${isThermal ? '6px' : isA5 ? '8px' : '10px'};
	}
	.store-name { font-size: ${isThermal ? '15px' : isA5 ? '16px' : '20px'}; font-weight: 700; color: #00288e; margin: 0; }
	.doc-kind { font-size: ${isThermal || isA5 ? '10.5px' : '12px'}; font-weight: 700; letter-spacing: 0.06em; color: #374151; text-transform: uppercase; }
	.meta { color: #4b5563; font-size: ${isThermal ? '10px' : isA5 ? '10.5px' : '12px'}; }
	.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-variant-numeric: tabular-nums; }
	.party-box {
		display: flex;
		flex-direction: ${isThermal ? 'column' : 'row'};
		justify-content: space-between;
		gap: ${isA5 ? '6px' : '8px'};
		background: #f8f7fc;
		border: 1px solid #d1d5db;
		border-radius: 4px;
		padding: ${isA5 ? '6px 8px' : '8px 10px'};
		margin-bottom: ${isA5 ? '8px' : '12px'};
	}
	table { width: 100%; border-collapse: collapse; margin-bottom: ${isA5 ? '8px' : '12px'}; }
	th, td { padding: ${isThermal ? '5px 3px' : isA5 ? '5px 4px' : '8px 6px'}; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
	th { background: #f3f4f6; font-size: ${isThermal || isA5 ? '10px' : '11px'}; text-transform: uppercase; letter-spacing: 0.03em; color: #374151; text-align: left; }
	.num { text-align: right; white-space: nowrap; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-variant-numeric: tabular-nums; }
	.strong { font-weight: 600; }
	.item-name { font-weight: 600; color: #111827; }
	.item-meta { font-size: ${isThermal ? '9.5px' : isA5 ? '10px' : '11px'}; color: #6b7280; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
	.totals {
		margin-left: auto;
		width: ${isThermal ? '100%' : isA5 ? '220px' : '280px'};
		border: 1px solid #d1d5db;
		border-radius: 4px;
		padding: ${isA5 ? '6px 8px' : '8px 10px'};
	}
	.tot-row { display: flex; justify-content: space-between; padding: ${isA5 ? '2px 0' : '3px 0'}; }
	.tot-grand {
		border-top: 2px solid #00288e;
		margin-top: ${isA5 ? '4px' : '6px'};
		padding-top: ${isA5 ? '4px' : '6px'};
		font-size: ${isThermal || isA5 ? '13px' : '15px'};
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
				${shopAddress ? `<div class="meta">${escapeHtml(shopAddress)}</div>` : ''}
				${shopPhone ? `<div class="meta mono">Ph: ${escapeHtml(shopPhone)}</div>` : ''}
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

function wrapTextLines(raw: string, maxChars: number, maxLines: number): string[] {
	const words = raw.trim().split(/\s+/).filter(Boolean);
	if (words.length === 0) return [];
	const lines: string[] = [];
	let current = '';
	for (let i = 0; i < words.length; i++) {
		const word = words[i];
		const candidate = current ? `${current} ${word}` : word;
		if (candidate.length <= maxChars) {
			current = candidate;
			continue;
		}
		if (current) {
			lines.push(current);
			if (lines.length === maxLines) {
				lines[maxLines - 1] = truncateText(`${lines[maxLines - 1]} ${words.slice(i).join(' ')}`, maxChars);
				return lines;
			}
			current = word.length <= maxChars ? word : word.slice(0, maxChars);
		} else {
			lines.push(word.slice(0, maxChars));
			if (lines.length === maxLines) {
				const tail = word.slice(maxChars) + (i + 1 < words.length ? ` ${words.slice(i + 1).join(' ')}` : '');
				if (tail) lines[maxLines - 1] = truncateText(lines[maxLines - 1] + tail, maxChars);
				return lines;
			}
			current = word.slice(maxChars);
			while (current.length > maxChars) {
				lines.push(current.slice(0, maxChars));
				if (lines.length === maxLines) {
					lines[maxLines - 1] = truncateText(current, maxChars);
					return lines;
				}
				current = current.slice(maxChars);
			}
		}
	}
	if (current) lines.push(current);
	return lines.slice(0, maxLines);
}

interface PdfPageSpec {
	width: number;
	height: number;
	marginX: number;
	topY: number;
	bottomRuleY: number;
	footerY: number;
	pageBreakItemY: number;
	pageBreakTotalY: number;
	storeX: number;
	storeSize: number;
	storeMaxChars: number;
	addrMaxChars: number;
	titleSize: number;
	metaSize: number;
	lineGap: number;
	partyValueX: number;
	partyMaxChars: number;
	itemX: number;
	qtyX: number;
	rateX: number;
	gstX: number;
	itemSize: number;
	itemMaxChars: number;
	totalsLabelX: number;
	totalsSize: number;
	grandSize: number;
	footerSize: number;
}

const A4_PDF_SPEC: PdfPageSpec = {
	width: 595,
	height: 842,
	marginX: 40,
	topY: 800,
	bottomRuleY: 58,
	footerY: 44,
	pageBreakItemY: 140,
	pageBreakTotalY: 130,
	storeX: 94,
	storeSize: 16,
	storeMaxChars: 38,
	addrMaxChars: 56,
	titleSize: 11,
	metaSize: 9,
	lineGap: 13,
	partyValueX: 104,
	partyMaxChars: 55,
	itemX: 64,
	qtyX: 330,
	rateX: 410,
	gstX: 462,
	itemSize: 9.5,
	itemMaxChars: 40,
	totalsLabelX: 360,
	totalsSize: 9.5,
	grandSize: 11,
	footerSize: 8.5
};

const A5_PDF_SPEC: PdfPageSpec = {
	width: 420,
	height: 595,
	marginX: 24,
	topY: 564,
	bottomRuleY: 46,
	footerY: 34,
	pageBreakItemY: 112,
	pageBreakTotalY: 104,
	storeX: 78,
	storeSize: 11,
	storeMaxChars: 18,
	addrMaxChars: 34,
	titleSize: 7.5,
	metaSize: 7.5,
	lineGap: 11,
	partyValueX: 82,
	partyMaxChars: 36,
	itemX: 42,
	qtyX: 232,
	rateX: 292,
	gstX: 330,
	itemSize: 8,
	itemMaxChars: 26,
	totalsLabelX: 230,
	totalsSize: 8.5,
	grandSize: 9.5,
	footerSize: 7.5
};

const PDF_PAGE_SPECS: Record<PrintPaperFormat, PdfPageSpec> = {
	a4: A4_PDF_SPEC,
	a5: A5_PDF_SPEC,
	thermal80: A5_PDF_SPEC,
	thermal58: A5_PDF_SPEC
};

/**
 * Pure offline PDF 1.4 generator for GST Tax Invoices / Bills of Supply / Credit Notes.
 * Produces a standards-compliant multi-page PDF without any external service or cloud dependency.
 */
export function buildInvoicePdfBytes(
	ctx: InvoiceDocumentContext,
	format: PrintPaperFormat = 'a4'
): Uint8Array {
	const { invoice, taxSettings, customerContact, documentKind = 'invoice', validDays = 7 } = ctx;
	const spec = PDF_PAGE_SPECS[format];
	const rightX = spec.width - spec.marginX;
	const amountX = rightX - 2;
	const isEstimation = documentKind === 'estimation';
	const invNo = formatInvoiceNumber(invoice, documentKind);
	const store = taxSettings.companyName.trim() || 'SVP';
	const shopAddress = (taxSettings.address ?? '').trim();
	const shopPhone = (taxSettings.phone ?? '').trim();
	const docTitle = isEstimation
		? 'ESTIMATION BILL / QUOTATION'
		: invoice.reversalOfId
			? 'CREDIT NOTE / INVOICE REVERSAL'
			: invoice.taxTotalMinor !== 0
				? 'TAX INVOICE'
				: 'BILL OF SUPPLY';
	const { sgstMinor, cgstMinor } = splitTaxMinor(invoice.taxTotalMinor, taxSettings);

	const pagesOps: string[][] = [];
	let ops: string[] = [];
	let y = spec.topY;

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
		rightEdge: number,
		yPos: number,
		size = 10,
		font: 'F1' | 'F2' | 'F3' = 'F3'
	) => {
		const safe = pdfSafeAscii(text);
		const charWidth = font === 'F3' ? size * 0.6 : size * 0.52;
		const x = Math.max(spec.marginX, Math.round(rightEdge - safe.length * charWidth));
		ops.push(`BT /${font} ${size} Tf 1 0 0 1 ${x} ${yPos} Tm (${safe}) Tj ET`);
	};

	const drawRule = (yPos: number, width = 0.7) => {
		ops.push(`${width} w ${spec.marginX} ${yPos} m ${rightX} ${yPos} l S`);
	};

	const startNewPage = (continued: boolean) => {
		ops = [];
		y = spec.topY;
		ops.push(...buildSvpPdfBadgeOps(spec.marginX, y - 10));
		drawText(truncateText(store, spec.storeMaxChars), spec.storeX, y, spec.storeSize, 'F2');
		drawRightText(
			continued ? `${docTitle} (Cont.)` : docTitle,
			rightX,
			y,
			spec.titleSize,
			'F2'
		);

		const leftLines: Array<{ text: string; font: 'F1' | 'F3' }> = [];
		if (shopAddress) {
			for (const addrLine of wrapTextLines(shopAddress, spec.addrMaxChars, 3)) {
				leftLines.push({ text: addrLine, font: 'F1' });
			}
		}
		if (shopPhone) {
			leftLines.push({ text: truncateText(`Ph: ${shopPhone}`, spec.addrMaxChars), font: 'F3' });
		}
		if (taxSettings.gstin) {
			leftLines.push({ text: `GSTIN: ${taxSettings.gstin}`, font: 'F3' });
		}
		if (taxSettings.homeState) {
			leftLines.push({ text: taxSettings.homeState, font: 'F1' });
		}
		const rightLines = [
			`Bill No: ${invNo}`,
			`Date: ${formatInvoiceDate(invoice.createdAt)}`
		];
		const headerRows = Math.max(leftLines.length, rightLines.length);
		y -= spec.lineGap + 3;
		for (let i = 0; i < headerRows; i++) {
			const left = leftLines[i];
			const right = rightLines[i];
			if (left) drawText(left.text, spec.storeX, y, spec.metaSize, left.font);
			if (right) drawRightText(right, rightX, y, spec.metaSize, 'F3');
			y -= spec.lineGap;
		}
		y += 3;
		drawRule(y, 1.4);
		y -= spec.lineGap + 5;

		if (!continued) {
			drawText(isEstimation ? 'Prepared For:' : 'Billed To:', spec.marginX, y, spec.metaSize, 'F2');
			drawText(
				truncateText(invoice.partyName, spec.partyMaxChars),
				spec.partyValueX,
				y,
				spec.totalsSize,
				'F1'
			);
			drawRightText(
				isEstimation ? `Valid: ${validDays} days` : `Status: ${invoice.status.toUpperCase()}`,
				rightX,
				y,
				spec.metaSize,
				'F2'
			);
			y -= spec.lineGap + 1;
			if (customerContact) {
				drawText(`Phone: ${customerContact}`, spec.partyValueX, y, spec.metaSize, 'F3');
				y -= spec.lineGap + 1;
			}
			y -= 5;
		}

		// Table header
		drawRule(y + 11, 0.8);
		drawText('#', spec.marginX + 2, y, spec.metaSize, 'F2');
		drawText('Item / SKU', spec.itemX, y, spec.metaSize, 'F2');
		drawRightText('Qty', spec.qtyX, y, spec.metaSize, 'F2');
		drawRightText('Rate', spec.rateX, y, spec.metaSize, 'F2');
		drawRightText('GST', spec.gstX, y, spec.metaSize, 'F2');
		drawRightText('Amount', amountX, y, spec.metaSize, 'F2');
		y -= 6;
		drawRule(y, 0.8);
		y -= spec.lineGap + 3;
		pagesOps.push(ops);
	};

	startNewPage(false);

	invoice.lines.forEach((line, idx) => {
		if (y < spec.pageBreakItemY) {
			startNewPage(true);
		}
		drawText(String(idx + 1), spec.marginX + 2, y, spec.metaSize, 'F3');
		drawText(truncateText(line.name, spec.itemMaxChars), spec.itemX, y, spec.itemSize, 'F2');
		drawRightText(
			`${line.quantity} ${truncateText(line.unit, 6)}`,
			spec.qtyX,
			y,
			spec.metaSize,
			'F3'
		);
		drawRightText(`Rs.${formatMinorUnits(line.unitPriceMinor)}`, spec.rateX, y, spec.metaSize, 'F3');
		drawRightText(formatTaxRate(line.taxRateBps), spec.gstX, y, spec.metaSize, 'F3');
		drawRightText(`Rs.${formatMinorUnits(line.lineTotalMinor)}`, amountX, y, spec.metaSize, 'F3');
		y -= spec.lineGap - 1;
		drawText(`SKU: ${line.sku}`, spec.itemX, y, Math.max(7, spec.metaSize - 1), 'F3');
		y -= spec.lineGap + 1;
	});

	if (y < spec.pageBreakTotalY) {
		startNewPage(true);
	}

	drawRule(y + 6, 0.8);
	y -= spec.lineGap - 1;
	drawText('Taxable Subtotal', spec.totalsLabelX, y, spec.totalsSize, 'F1');
	drawRightText(`Rs.${formatMinorUnits(invoice.subtotalMinor)}`, amountX, y, spec.totalsSize, 'F3');
	y -= spec.lineGap + 2;

	if (invoice.taxTotalMinor !== 0) {
		drawText('SGST', spec.totalsLabelX, y, spec.totalsSize, 'F1');
		drawRightText(`Rs.${formatMinorUnits(sgstMinor)}`, amountX, y, spec.totalsSize, 'F3');
		y -= spec.lineGap + 2;
		drawText('CGST', spec.totalsLabelX, y, spec.totalsSize, 'F1');
		drawRightText(`Rs.${formatMinorUnits(cgstMinor)}`, amountX, y, spec.totalsSize, 'F3');
		y -= spec.lineGap + 2;
	} else {
		drawText('Tax (Non-GST)', spec.totalsLabelX, y, spec.totalsSize, 'F1');
		drawRightText('Rs.0.00', amountX, y, spec.totalsSize, 'F3');
		y -= spec.lineGap + 2;
	}

	drawRule(y + 8, 1.2);
	y -= 6;
	drawText('GRAND TOTAL', spec.totalsLabelX, y, spec.grandSize, 'F2');
	drawRightText(`Rs.${formatMinorUnits(invoice.grandTotalMinor)}`, amountX, y, spec.grandSize, 'F2');

	// Footer
	drawRule(spec.bottomRuleY, 0.5);
	drawText(
		isEstimation
			? `Estimate only - not a Tax Invoice. Valid for ${validDays} days; prices subject to change.`
			: 'Computer-generated invoice. Thank you for your business!',
		spec.marginX,
		spec.footerY,
		spec.footerSize,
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
			`${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${spec.width} ${spec.height}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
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
