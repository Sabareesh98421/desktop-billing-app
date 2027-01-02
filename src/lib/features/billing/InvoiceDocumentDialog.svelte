<script lang="ts">
	import Check from '@lucide/svelte/icons/check';
	import Copy from '@lucide/svelte/icons/copy';
	import Download from '@lucide/svelte/icons/download';
	import FileCode2 from '@lucide/svelte/icons/file-code-2';
	import MessageCircle from '@lucide/svelte/icons/message-circle';
	import Printer from '@lucide/svelte/icons/printer';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Zap from '@lucide/svelte/icons/zap';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import {
		Dialog,
		DialogContent,
		DialogDescription,
		DialogHeader,
		DialogTitle
	} from '$lib/components/ui/dialog';
	import type { Invoice, TaxSettings } from '$lib/domain';
	import { tryAsync } from '$lib/errors';
	import { reportTransportFailure } from '$lib/state/health.svelte';
	import { formatMinorUnits, formatTaxRate } from '../inventory/presentation';
	import { getActiveBrandLogoSrc } from './brand-logo';
	import {
		buildEbillText,
		buildInvoiceHtmlDocument,
		buildInvoicePdfBytes,
		buildWhatsAppEbillUrl,
		downloadBlobFile,
		formatInvoiceDate,
		formatInvoiceNumber,
		printInvoiceDocument,
		type BillDocumentKind,
		type PrintPaperFormat
	} from './invoice-document';
	import {
		PAPER_FORMAT_OPTIONS,
		buildEscPosReceiptBytes,
		listSystemPrinters,
		loadPrinterPreferences,
		printRawReceipt,
		savePrinterPreferences,
		type PrinterPreferences,
		type SystemPrinter
	} from './printer';

	let {
		open = $bindable(false),
		invoice,
		taxSettings,
		customerContact = '',
		documentKind = 'invoice',
		validDays = 7
	}: {
		open: boolean;
		invoice: Invoice | null;
		taxSettings: TaxSettings;
		customerContact?: string;
		documentKind?: BillDocumentKind;
		validDays?: number;
	} = $props();

	const initialPrefs = loadPrinterPreferences();
	let prefs = $state<PrinterPreferences>(initialPrefs);
	let paperFormat = $state<PrintPaperFormat>(initialPrefs.paperFormat);
	let selectedPrinter = $state(initialPrefs.printerName);
	let copies = $state(initialPrefs.copies);
	let printers = $state<SystemPrinter[]>([]);
	let loadingPrinters = $state(false);
	let directPrinting = $state(false);
	let feedback = $state('');
	let copied = $state(false);

	let isEstimation = $derived(documentKind === 'estimation');
	let isThermal = $derived(paperFormat === 'thermal80' || paperFormat === 'thermal58');
	let invoiceNumber = $derived(invoice ? formatInvoiceNumber(invoice, documentKind) : '');

	let splitTax = $derived.by(() => {
		if (!invoice || invoice.taxTotalMinor === 0) return { sgst: 0, cgst: 0 };
		const sign = invoice.taxTotalMinor < 0 ? -1 : 1;
		const abs = Math.abs(invoice.taxTotalMinor);
		const sgst =
			taxSettings.splitMode === 'custom'
				? Math.floor((abs * taxSettings.sgstShareBps + 5_000) / 10_000)
				: Math.floor(abs / 2);
		return { sgst: sign * sgst, cgst: sign * (abs - sgst) };
	});

	$effect(() => {
		if (!open) return;
		const latest = loadPrinterPreferences();
		prefs = latest;
		paperFormat = latest.paperFormat;
		selectedPrinter = latest.printerName;
		copies = latest.copies;
		feedback = '';
		void refreshPrinters();
	});

	async function refreshPrinters() {
		loadingPrinters = true;
		const res = await listSystemPrinters();
		loadingPrinters = false;
		if (!res.ok) {
			if (res.error.code === 'TAURI_UNAVAILABLE') {
				reportTransportFailure(res.error);
			}
			feedback = res.error.message;
			return;
		}
		printers = res.data;
		if (!selectedPrinter) {
			const def = printers.find((p) => p.isDefault);
			if (def) selectedPrinter = def.name;
		}
	}

	function persistQuickSelection() {
		const next: PrinterPreferences = {
			...prefs,
			paperFormat,
			printerName: selectedPrinter,
			copies
		};
		prefs = next;
		savePrinterPreferences(next);
	}

	function docContext() {
		return {
			invoice: invoice!,
			taxSettings,
			customerContact,
			documentKind,
			validDays,
			footerNote: prefs.footerNote
		};
	}

	function paperLabel(fmt: PrintPaperFormat): string {
		return PAPER_FORMAT_OPTIONS.find((o) => o.id === fmt)?.shortLabel ?? fmt;
	}

	function handlePrint() {
		if (!invoice) return;
		persistQuickSelection();
		const ok = printInvoiceDocument(docContext(), paperFormat);
		feedback = ok
			? `Sent ${invoiceNumber} to print dialog (${paperLabel(paperFormat)}).`
			: 'Print dialog could not open in this environment.';
	}

	async function handleDirectThermalPrint() {
		if (!invoice || directPrinting) return;
		const targetPrinter = selectedPrinter.trim() || printers.find((p) => p.isDefault)?.name || '';
		if (!targetPrinter) {
			feedback = 'No OS printer detected. Use "Print Bill" to print via the system dialog.';
			return;
		}
		persistQuickSelection();
		directPrinting = true;
		const thermalSize: 'thermal80' | 'thermal58' =
			paperFormat === 'thermal58' ? 'thermal58' : 'thermal80';
		const escPos = buildEscPosReceiptBytes(docContext(), thermalSize, prefs.cutPaper);
		const res = await printRawReceipt(targetPrinter, escPos, copies);
		directPrinting = false;
		feedback = res.ok ? res.data : res.error.message;
	}

	function handleDownloadPdf() {
		if (!invoice) return;
		const sizeSuffix = paperFormat === 'a4' ? 'a4' : 'a5';
		const filename = `${invoiceNumber}-${sizeSuffix}.pdf`;
		const pdfBytes = buildInvoicePdfBytes(docContext(), paperFormat);
		const ok = downloadBlobFile(pdfBytes, filename, 'application/pdf');
		feedback = ok ? `Saved ${filename} offline.` : 'Could not save PDF file.';
	}

	function handleDownloadEbillHtml() {
		if (!invoice) return;
		const html = buildInvoiceHtmlDocument(docContext(), paperFormat);
		const ok = downloadBlobFile(html, `${invoiceNumber}-ebill.html`, 'text/html;charset=utf-8');
		feedback = ok ? `Saved ${invoiceNumber}-ebill.html.` : 'Could not save E-Bill HTML.';
	}

	async function handleCopyEbill() {
		if (!invoice || typeof navigator === 'undefined' || !navigator.clipboard) return;
		const text = buildEbillText(docContext());
		const res = await tryAsync(() => navigator.clipboard.writeText(text));
		if (res.ok) {
			copied = true;
			feedback = 'E-Bill copied to clipboard (ready for WhatsApp / SMS / Email).';
			setTimeout(() => (copied = false), 2500);
		} else {
			feedback = 'Could not access clipboard.';
		}
	}

	function handleWhatsApp() {
		if (!invoice || typeof window === 'undefined') return;
		const text = buildEbillText(docContext());
		const url = buildWhatsAppEbillUrl(text, customerContact);
		window.open(url, '_blank', 'noopener,noreferrer');
		feedback = 'Opened WhatsApp E-Bill share.';
	}
</script>

<Dialog bind:open>
	<DialogContent class="max-h-[90dvh] gap-gutter-md overflow-y-auto rounded-card sm:max-w-3xl">
		{#if invoice}
			<DialogHeader>
				<div class="flex flex-wrap items-center justify-between gap-gutter-sm pr-6">
					<div>
						<DialogTitle class="font-heading text-headline-md">
							{isEstimation ? 'Estimation Bill' : invoice.reversalOfId ? 'Credit Note' : 'Invoice'} · <span class="tabular-mono">{invoiceNumber}</span>
						</DialogTitle>
						<DialogDescription class="text-body-sm text-on-surface-variant">
							Print (A4 / A5 / 80mm / 58mm thermal), direct ESC/POS receipt, offline PDF, or E-Bill.
						</DialogDescription>
					</div>
					<div
						class="inline-flex flex-wrap rounded-sm border border-outline-variant bg-surface-container-low p-0.5"
						role="group"
						aria-label="Paper format"
					>
						{#each PAPER_FORMAT_OPTIONS as opt (opt.id)}
							<button
								type="button"
								aria-pressed={paperFormat === opt.id}
								onclick={() => {
									paperFormat = opt.id;
									persistQuickSelection();
								}}
								class="cursor-pointer rounded-sm px-2.5 py-1 text-label-sm font-semibold {paperFormat ===
								opt.id
									? 'bg-primary text-on-primary'
									: 'text-on-surface-variant hover:text-on-surface'}"
							>
								{opt.shortLabel}
							</button>
						{/each}
					</div>
				</div>
			</DialogHeader>

			<!-- Installed Printer & Copies Bar -->
			<div class="flex flex-wrap items-center justify-between gap-gutter-sm rounded-sm border border-outline-variant bg-surface-container-low px-gutter-md py-gutter-sm text-body-sm">
				<div class="flex flex-wrap items-center gap-gutter-sm">
					<label for="doc-printer-select" class="text-label-sm font-semibold text-on-surface-variant uppercase">
						Printer
					</label>
					<select
						id="doc-printer-select"
						bind:value={selectedPrinter}
						onchange={persistQuickSelection}
						class="h-8 max-w-xs rounded-sm border border-outline-variant bg-surface px-2 text-body-sm text-on-surface focus:border-primary focus:outline-none"
					>
						<option value="">System Default Printer</option>
						{#each printers as p (p.name)}
							<option value={p.name}>
								{p.name}{p.isDefault ? ' (Default)' : ''} · {p.status}
							</option>
						{/each}
					</select>
					<button
						type="button"
						aria-label="Refresh installed printers"
						onclick={refreshPrinters}
						disabled={loadingPrinters}
						class="inline-flex h-8 cursor-pointer items-center gap-1 rounded-sm border border-outline-variant bg-surface px-2 text-label-sm text-on-surface-variant hover:text-on-surface"
					>
						<RefreshCw class="size-3.5 {loadingPrinters ? 'animate-spin' : ''}" />
						{printers.length > 0 ? `${printers.length} found` : 'Detect'}
					</button>
				</div>

				<div class="flex items-center gap-gutter-xs">
					<label for="doc-copies-select" class="text-label-sm font-semibold text-on-surface-variant uppercase">
						Copies
					</label>
					<select
						id="doc-copies-select"
						bind:value={copies}
						onchange={persistQuickSelection}
						class="tabular-mono h-8 rounded-sm border border-outline-variant bg-surface px-2 text-mono-sm text-on-surface focus:border-primary focus:outline-none"
					>
						{#each [1, 2, 3] as n (n)}
							<option value={n}>{n}</option>
						{/each}
					</select>
				</div>
			</div>

			<!-- Primary Actions Bar -->
			<div class="flex flex-wrap items-center gap-gutter-sm">
				<Button type="button" size="sm" class="rounded-sm" onclick={handlePrint}>
					<Printer class="size-4" /> Print Bill ({paperLabel(paperFormat)})
				</Button>
				{#if isThermal}
					<Button
						type="button"
						size="sm"
						variant="outline"
						class="rounded-sm border-primary/40 bg-primary-tint/30 text-on-primary-tint"
						disabled={directPrinting}
						onclick={handleDirectThermalPrint}
					>
						<Zap class="size-4" />
						{directPrinting ? 'Sending ESC/POS…' : 'Direct Thermal Print'}
					</Button>
				{/if}
				<Button type="button" size="sm" variant="outline" class="rounded-sm bg-surface" onclick={handleDownloadPdf}>
					<Download class="size-4" /> Download PDF
				</Button>
				<Button type="button" size="sm" variant="outline" class="rounded-sm bg-surface" onclick={handleCopyEbill}>
					{#if copied}
						<Check class="size-4 text-success" /> Copied E-Bill
					{:else}
						<Copy class="size-4" /> Copy E-Bill
					{/if}
				</Button>
				<Button type="button" size="sm" variant="outline" class="rounded-sm bg-surface" onclick={handleWhatsApp}>
					<MessageCircle class="size-4" /> WhatsApp E-Bill
				</Button>
				<Button type="button" size="sm" variant="outline" class="rounded-sm bg-surface" onclick={handleDownloadEbillHtml}>
					<FileCode2 class="size-4" /> Save E-Bill HTML
				</Button>
			</div>

			{#if feedback}
				<div class="rounded-sm border border-primary/30 bg-primary-tint/50 px-gutter-md py-1.5 text-body-sm text-on-primary-tint" role="status">
					{feedback}
				</div>
			{/if}

			<!-- Live Visual Invoice Preview -->
			<div
				class="mx-auto w-full rounded-card border border-outline-variant bg-surface p-gutter-lg {paperFormat === 'thermal58'
					? 'max-w-[240px] p-gutter-sm text-xs'
					: paperFormat === 'thermal80'
						? 'max-w-xs'
						: paperFormat === 'a5'
							? 'max-w-lg'
							: ''}"
			>
				<div class="flex flex-wrap items-start justify-between gap-gutter-sm border-b-2 border-primary pb-gutter-sm">
					<div class="flex items-center gap-gutter-sm">
						<img src={getActiveBrandLogoSrc()} alt={taxSettings.companyName.trim() || 'SVP'} class="h-10 max-w-28 w-auto shrink-0 rounded-xs object-contain" />
						<div>
							<h3 class="font-heading text-headline-md font-bold text-primary">
								{taxSettings.companyName.trim() || 'SVP'}
							</h3>
							{#if taxSettings.address?.trim()}
								<p class="text-body-sm text-on-surface-variant">{taxSettings.address.trim()}</p>
							{/if}
							{#if taxSettings.phone?.trim()}
								<p class="tabular-mono text-mono-sm text-on-surface-variant">Ph: {taxSettings.phone.trim()}</p>
							{/if}
							{#if taxSettings.gstin}
								<p class="tabular-mono text-mono-sm text-on-surface-variant">GSTIN: {taxSettings.gstin}</p>
							{/if}
							{#if taxSettings.homeState}
								<p class="text-body-sm text-on-surface-variant">{taxSettings.homeState}</p>
							{/if}
						</div>
					</div>
					<div class="text-right">
						<Badge class={isEstimation ? 'bg-warning-container text-on-warning-container' : 'bg-primary-tint text-on-primary-tint'}>
							{isEstimation
								? 'ESTIMATION BILL'
								: invoice.reversalOfId
									? 'CREDIT NOTE'
									: invoice.taxTotalMinor !== 0
										? 'TAX INVOICE'
										: 'BILL OF SUPPLY'}
						</Badge>
						<p class="tabular-mono mt-1 text-mono-sm font-semibold text-on-surface">{invoiceNumber}</p>
						<p class="tabular-mono text-mono-sm text-on-surface-variant">{formatInvoiceDate(invoice.createdAt)}</p>
					</div>
				</div>

				<div class="my-gutter-md flex flex-wrap justify-between gap-gutter-sm rounded-sm border border-outline-variant bg-surface-container-low px-gutter-md py-gutter-sm text-body-sm">
					<div>
						<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">
							{isEstimation ? 'Prepared For' : 'Billed To'}
						</span>
						<span class="font-semibold text-on-surface">{invoice.partyName}</span>
						{#if customerContact}
							<span class="tabular-mono block text-mono-sm text-on-surface-variant">{customerContact}</span>
						{/if}
					</div>
					<div class="text-right">
						<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">
							{isEstimation ? 'Validity' : 'Status'}
						</span>
						<span class="font-semibold text-on-surface uppercase">
							{isEstimation ? `Estimate (${validDays} days)` : invoice.status}
						</span>
					</div>
				</div>

				<div class="overflow-x-auto">
					<table class="w-full border-collapse text-left text-body-sm">
						<thead class="border-b border-outline-variant bg-surface-container-low">
							<tr>
								<th class="px-2 py-1.5 text-label-sm font-semibold text-on-surface-variant uppercase">Item</th>
								{#if !isThermal}
									<th class="px-2 py-1.5 text-right text-label-sm font-semibold text-on-surface-variant uppercase">Qty</th>
									<th class="px-2 py-1.5 text-right text-label-sm font-semibold text-on-surface-variant uppercase">Rate</th>
								{/if}
								<th class="px-2 py-1.5 text-right text-label-sm font-semibold text-on-surface-variant uppercase">GST</th>
								<th class="px-2 py-1.5 text-right text-label-sm font-semibold text-on-surface-variant uppercase">Amount</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-outline-variant">
							{#each invoice.lines as line (line.id)}
								<tr>
									<td class="px-2 py-1.5">
										<div class="font-medium text-on-surface">{line.name}</div>
										<div class="tabular-mono text-mono-sm text-on-surface-variant">
											{line.sku}{isThermal
												? ` · ${line.quantity} ${line.unit} × ₹${formatMinorUnits(line.unitPriceMinor)}`
												: ''}
										</div>
									</td>
									{#if !isThermal}
										<td class="tabular-mono px-2 py-1.5 text-right text-mono-sm">
											{line.quantity} {line.unit}
										</td>
										<td class="tabular-mono px-2 py-1.5 text-right text-mono-sm">
											₹{formatMinorUnits(line.unitPriceMinor)}
										</td>
									{/if}
									<td class="tabular-mono px-2 py-1.5 text-right text-mono-sm text-on-surface-variant">
										{formatTaxRate(line.taxRateBps)}
									</td>
									<td class="tabular-mono px-2 py-1.5 text-right text-mono-sm font-semibold text-on-surface">
										₹{formatMinorUnits(line.lineTotalMinor)}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>

				<div class="mt-gutter-md ml-auto w-full max-w-xs space-y-1 rounded-sm border border-outline-variant bg-surface-container-low p-gutter-sm text-body-sm">
					<div class="flex justify-between">
						<span class="text-on-surface-variant">Taxable Subtotal</span>
						<span class="tabular-mono">₹{formatMinorUnits(invoice.subtotalMinor)}</span>
					</div>
					{#if invoice.taxTotalMinor !== 0}
						<div class="flex justify-between">
							<span class="text-on-surface-variant">SGST</span>
							<span class="tabular-mono">₹{formatMinorUnits(splitTax.sgst)}</span>
						</div>
						<div class="flex justify-between">
							<span class="text-on-surface-variant">CGST</span>
							<span class="tabular-mono">₹{formatMinorUnits(splitTax.cgst)}</span>
						</div>
					{:else}
						<div class="flex justify-between">
							<span class="text-on-surface-variant">Tax</span>
							<span class="tabular-mono">₹0.00 (Non-GST)</span>
						</div>
					{/if}
					<div class="flex justify-between border-t-2 border-primary pt-1.5 font-bold text-primary">
						<span>{isEstimation ? 'Estimated Total' : 'Grand Total'}</span>
						<span class="tabular-mono">₹{formatMinorUnits(invoice.grandTotalMinor)}</span>
					</div>
				</div>
				{#if isEstimation}
					<p class="mt-gutter-md border-t border-dashed border-outline-variant pt-gutter-sm text-center text-body-sm text-on-surface-variant">
						Estimate only — not a Tax Invoice. Valid for {validDays} days; prices &amp; stock subject to confirmation.
					</p>
				{/if}
				{#if prefs.footerNote.trim()}
					<p class="mt-gutter-xs text-center text-body-sm text-on-surface-variant">
						{prefs.footerNote.trim()}
					</p>
				{/if}
			</div>
		{/if}
	</DialogContent>
</Dialog>
