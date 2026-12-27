<script lang="ts">
	import Check from '@lucide/svelte/icons/check';
	import Copy from '@lucide/svelte/icons/copy';
	import Download from '@lucide/svelte/icons/download';
	import FileCode2 from '@lucide/svelte/icons/file-code-2';
	import MessageCircle from '@lucide/svelte/icons/message-circle';
	import Printer from '@lucide/svelte/icons/printer';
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
	import { formatMinorUnits, formatTaxRate } from '../inventory/presentation';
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

	let paperFormat = $state<PrintPaperFormat>('a4');
	let feedback = $state('');
	let copied = $state(false);

	let isEstimation = $derived(documentKind === 'estimation');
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

	function docContext() {
		return {
			invoice: invoice!,
			taxSettings,
			customerContact,
			documentKind,
			validDays
		};
	}

	function handlePrint() {
		if (!invoice) return;
		const ok = printInvoiceDocument(docContext(), paperFormat);
		feedback = ok
			? `Sent ${invoiceNumber} to printer (${paperFormat === 'thermal80' ? '80mm Thermal' : 'A4'}).`
			: 'Print dialog could not open in this environment.';
	}

	function handleDownloadPdf() {
		if (!invoice) return;
		const pdfBytes = buildInvoicePdfBytes(docContext());
		const ok = downloadBlobFile(pdfBytes, `${invoiceNumber}.pdf`, 'application/pdf');
		feedback = ok ? `Saved ${invoiceNumber}.pdf offline.` : 'Could not save PDF file.';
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
							Print (A4 / 80mm thermal), download offline PDF, or share as an E-Bill.
						</DialogDescription>
					</div>
					<div
						class="inline-flex rounded-sm border border-outline-variant bg-surface-container-low p-0.5"
						role="group"
						aria-label="Paper format"
					>
						<button
							type="button"
							aria-pressed={paperFormat === 'a4'}
							onclick={() => (paperFormat = 'a4')}
							class="cursor-pointer rounded-sm px-2.5 py-1 text-label-sm font-semibold {paperFormat === 'a4'
								? 'bg-primary text-on-primary'
								: 'text-on-surface-variant hover:text-on-surface'}"
						>
							{isEstimation ? 'A4 Estimation' : 'A4 Tax Invoice'}
						</button>
						<button
							type="button"
							aria-pressed={paperFormat === 'thermal80'}
							onclick={() => (paperFormat = 'thermal80')}
							class="cursor-pointer rounded-sm px-2.5 py-1 text-label-sm font-semibold {paperFormat === 'thermal80'
								? 'bg-primary text-on-primary'
								: 'text-on-surface-variant hover:text-on-surface'}"
						>
							80mm Thermal
						</button>
					</div>
				</div>
			</DialogHeader>

			<!-- Primary Actions Bar -->
			<div class="flex flex-wrap items-center gap-gutter-sm">
				<Button type="button" size="sm" class="rounded-sm" onclick={handlePrint}>
					<Printer class="size-4" /> Print Bill
				</Button>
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
				class="mx-auto w-full rounded-card border border-outline-variant bg-surface p-gutter-lg {paperFormat === 'thermal80'
					? 'max-w-xs'
					: ''}"
			>
				<div class="flex flex-wrap items-start justify-between gap-gutter-sm border-b-2 border-primary pb-gutter-sm">
					<div>
						<h3 class="font-heading text-headline-md font-bold text-primary">
							{taxSettings.companyName.trim() || 'Desktop Billing Store'}
						</h3>
						{#if taxSettings.gstin}
							<p class="tabular-mono text-mono-sm text-on-surface-variant">GSTIN: {taxSettings.gstin}</p>
						{/if}
						{#if taxSettings.homeState}
							<p class="text-body-sm text-on-surface-variant">{taxSettings.homeState}</p>
						{/if}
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
								{#if paperFormat === 'a4'}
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
											{line.sku}{paperFormat === 'thermal80'
												? ` · ${line.quantity} ${line.unit} × ₹${formatMinorUnits(line.unitPriceMinor)}`
												: ''}
										</div>
									</td>
									{#if paperFormat === 'a4'}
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
			</div>
		{/if}
	</DialogContent>
</Dialog>
