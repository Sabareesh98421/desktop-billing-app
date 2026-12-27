<script lang="ts">
	import { onMount } from 'svelte';
	import ArrowDownLeft from '@lucide/svelte/icons/arrow-down-left';
	import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
	import FileSpreadsheet from '@lucide/svelte/icons/file-spreadsheet';
	import Plus from '@lucide/svelte/icons/plus';
	import Printer from '@lucide/svelte/icons/printer';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import ReceiptText from '@lucide/svelte/icons/receipt-text';
	import Search from '@lucide/svelte/icons/search';
	import AppShell from '$lib/components/app-shell.svelte';
	import PaginationBar from '$lib/components/pagination-bar.svelte';
	import { paginateItems } from '$lib/components/pagination';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import {
		Dialog,
		DialogContent,
		DialogDescription,
		DialogHeader,
		DialogTitle
	} from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import type {
		LedgerEntry,
		PartyBalance,
		PartyType,
		PaymentDirection,
		TaxSettings
	} from '$lib/domain';
	import { createParty, formatInvoiceDate } from '$lib/features/billing';
	import { formatMinorUnits } from '$lib/features/inventory';
	import { defaultTaxSettings, getTaxSettings } from '$lib/features/settings';
	import {
		filterPartyBalances,
		ledgerRefLabel,
		listPartyBalances,
		listPartyLedger,
		parseRupeesInputToMinor,
		printPartyStatement,
		recordPayment,
		recordSupplierBill,
		summarizePartyBalances,
		type PartyBalanceFilter,
		type PartyLedgerMode
	} from './index';

	let {
		mode,
		currentPath
	}: {
		mode: PartyLedgerMode;
		currentPath: string;
	} = $props();

	let balances = $state<PartyBalance[]>([]);
	let taxSettings = $state<TaxSettings>(defaultTaxSettings());
	let loading = $state(true);
	let offlineNotice = $state(false);
	let errorMessage = $state('');
	let successMessage = $state('');

	let query = $state('');
	let statusFilter = $state<PartyBalanceFilter>('all');
	let partyPage = $state(1);
	let partyPageSize = $state(15);
	let statementPage = $state(1);
	let statementPageSize = $state(15);

	// Add Party dialog
	let addOpen = $state(false);
	let addName = $state('');
	let addContact = $state('');
	let addType = $state<PartyType>('customer');
	let addOpeningRupees = $state('');
	let addSubmitting = $state(false);
	let addError = $state('');

	// Record Payment / Supplier Bill dialog
	type EntryModalKind = 'payment_in' | 'payment_out' | 'supplier_bill';
	let entryOpen = $state(false);
	let entryKind = $state<EntryModalKind>('payment_in');
	let entryTarget = $state<PartyBalance | null>(null);
	let entryAmountRupees = $state('');
	let entryMethod = $state('Cash');
	let entryReference = $state('');
	let entrySubmitting = $state(false);
	let entryError = $state('');

	// Statement / Ledger history dialog
	let statementOpen = $state(false);
	let statementTarget = $state<PartyBalance | null>(null);
	let statementEntries = $state<LedgerEntry[]>([]);
	let statementLoading = $state(false);

	let pageTitle = $derived(
		mode === 'creditors'
			? 'Creditors (Suppliers & Payables)'
			: mode === 'debtors'
				? 'Debtors (Customers & Receivables)'
				: 'Parties & Accounts'
	);

	let pageSubtitle = $derived(
		mode === 'creditors'
			? 'Track supplier bills, payables owed by the shop, and outgoing settlements.'
			: mode === 'debtors'
				? 'Track customer receivables, credit invoices, and incoming collections.'
				: 'All customers and suppliers with live double-entry running ledger balances.'
	);

	let summary = $derived(summarizePartyBalances(balances, mode));
	let visibleParties = $derived(filterPartyBalances(balances, mode, query, statusFilter));
	let partyPageSlice = $derived(paginateItems(visibleParties, partyPage, partyPageSize));
	let statementPageSlice = $derived(paginateItems(statementEntries, statementPage, statementPageSize));

	onMount(() => {
		void load();
	});

	async function load() {
		loading = true;
		errorMessage = '';
		const [balRes, taxRes] = await Promise.all([listPartyBalances(), getTaxSettings()]);
		loading = false;
		if (!balRes.ok) {
			offlineNotice = true;
			return;
		}
		offlineNotice = false;
		balances = balRes.data;
		if (taxRes.ok) taxSettings = taxRes.data;
	}

	function openAddDialog() {
		addName = '';
		addContact = '';
		addType = mode === 'creditors' ? 'supplier' : 'customer';
		addOpeningRupees = '';
		addError = '';
		addOpen = true;
	}

	async function handleAddParty(event: SubmitEvent) {
		event.preventDefault();
		if (addSubmitting) return;
		addError = '';
		const name = addName.trim();
		if (!name) {
			addError = 'Party name is required.';
			return;
		}
		const openingMinorAbs = parseRupeesInputToMinor(addOpeningRupees);
		if (openingMinorAbs === null) {
			addError = 'Enter a valid opening amount (e.g., 5000 or 1250.50).';
			return;
		}
		// Creditors (suppliers) start with negative opening payable; debtors start with positive receivable
		const openingBalanceMinor =
			addType === 'supplier' ? -openingMinorAbs : openingMinorAbs;

		addSubmitting = true;
		const res = await createParty({
			name,
			partyType: addType,
			contact: addContact.trim(),
			openingBalanceMinor
		});
		addSubmitting = false;
		if (!res.ok) {
			addError = res.error.message;
			return;
		}
		addOpen = false;
		successMessage = `Added ${res.data.name} (${res.data.partyType}).`;
		await load();
	}

	function openEntryDialog(target: PartyBalance, kind: EntryModalKind) {
		entryTarget = target;
		entryKind = kind;
		const suggestedMinor =
			kind === 'payment_in' && target.currentBalanceMinor > 0
				? target.currentBalanceMinor
				: kind === 'payment_out' && target.currentBalanceMinor < 0
					? Math.abs(target.currentBalanceMinor)
					: 0;
		entryAmountRupees =
			suggestedMinor > 0 ? formatMinorUnits(suggestedMinor).replace(/,/g, '') : '';
		entryMethod = 'Cash';
		entryReference = '';
		entryError = '';
		entryOpen = true;
	}

	async function handleSubmitEntry(event: SubmitEvent) {
		event.preventDefault();
		if (!entryTarget || entrySubmitting) return;
		entryError = '';
		const amountMinor = parseRupeesInputToMinor(entryAmountRupees);
		if (amountMinor === null || amountMinor <= 0) {
			entryError = 'Enter a valid amount greater than ₹0.00.';
			return;
		}

		entrySubmitting = true;
		if (entryKind === 'supplier_bill') {
			const res = await recordSupplierBill({
				partyId: entryTarget.party.id,
				amountMinor,
				reference: entryReference.trim()
			});
			entrySubmitting = false;
			if (!res.ok) {
				entryError = res.error.message;
				return;
			}
			entryOpen = false;
			successMessage = `Recorded supplier bill ₹${formatMinorUnits(amountMinor)} for ${entryTarget.party.name}.`;
			await load();
			return;
		}

		const direction: PaymentDirection = entryKind === 'payment_in' ? 'in' : 'out';
		const res = await recordPayment({
			partyId: entryTarget.party.id,
			amountMinor,
			direction,
			method: entryMethod,
			linkedInvoiceId: null
		});
		entrySubmitting = false;
		if (!res.ok) {
			entryError = res.error.message;
			return;
		}
		entryOpen = false;
		successMessage =
			direction === 'in'
				? `Received ₹${formatMinorUnits(amountMinor)} from ${entryTarget.party.name} (${entryMethod}).`
				: `Paid ₹${formatMinorUnits(amountMinor)} to ${entryTarget.party.name} (${entryMethod}).`;
		await load();
	}

	async function openStatement(target: PartyBalance) {
		statementTarget = target;
		statementEntries = [];
		statementPage = 1;
		statementLoading = true;
		statementOpen = true;
		const res = await listPartyLedger(target.party.id);
		statementLoading = false;
		if (res.ok) {
			statementEntries = res.data;
		}
	}

	function handlePrintStatement() {
		if (!statementTarget) return;
		printPartyStatement(statementTarget, statementEntries, taxSettings.companyName);
	}
</script>

<svelte:head>
	<title>{pageTitle} · SVP</title>
</svelte:head>

<AppShell title={pageTitle} subtitle={pageSubtitle} {currentPath}>
	<div class="flex flex-col gap-gutter-lg">
		<!-- Header -->
		<div class="flex flex-wrap items-center justify-between gap-gutter-md">
			<div>
				<h1 class="font-heading text-headline-lg font-bold text-on-surface">{pageTitle}</h1>
				<p class="text-body-sm text-on-surface-variant">{pageSubtitle}</p>
			</div>
			<div class="flex flex-wrap items-center gap-gutter-sm">
				<Button type="button" size="sm" class="rounded-sm" onclick={openAddDialog}>
					<Plus class="size-4" />
					{mode === 'creditors'
						? 'Add Creditor'
						: mode === 'debtors'
							? 'Add Debtor'
							: 'Add Party'}
				</Button>
				<Button
					type="button"
					size="sm"
					variant="outline"
					class="rounded-sm bg-surface"
					disabled={loading}
					onclick={load}
				>
					<RefreshCw class="size-4 {loading ? 'animate-spin' : ''}" /> Refresh
				</Button>
			</div>
		</div>

		{#if offlineNotice}
			<div
				class="rounded-card border border-warning bg-warning-container p-gutter-md text-body-sm text-on-warning-container"
				role="status"
			>
				Preview mode: open the desktop app to manage live SQLite creditors, debtors, and ledger settlements.
			</div>
		{/if}
		{#if errorMessage}
			<div
				class="rounded-card border border-error bg-error-container p-gutter-md text-body-sm text-on-error-container"
				role="alert"
			>
				{errorMessage}
			</div>
		{/if}
		{#if successMessage}
			<div
				class="rounded-card border border-success bg-success-container p-gutter-md text-body-sm text-on-success-container"
				role="status"
			>
				{successMessage}
			</div>
		{/if}

		<!-- KPI Summary Strip -->
		<section class="grid grid-cols-1 gap-gutter-md sm:grid-cols-2 lg:grid-cols-4">
			{#if mode !== 'creditors'}
				<article class="rounded-card border border-outline-variant bg-surface p-gutter-md">
					<p class="text-label-sm font-semibold text-on-surface-variant uppercase">
						Total Receivable (Debtors)
					</p>
					<p class="tabular-mono mt-1 text-mono-lg font-semibold text-success">
						₹{formatMinorUnits(summary.totalReceivableMinor)}
					</p>
					<p class="mt-0.5 text-label-sm text-on-surface-variant">Amount customers owe shop</p>
				</article>
			{/if}
			{#if mode !== 'debtors'}
				<article class="rounded-card border border-outline-variant bg-surface p-gutter-md">
					<p class="text-label-sm font-semibold text-on-surface-variant uppercase">
						Total Payable (Creditors)
					</p>
					<p class="tabular-mono mt-1 text-mono-lg font-semibold text-error">
						₹{formatMinorUnits(summary.totalPayableMinor)}
					</p>
					<p class="mt-0.5 text-label-sm text-on-surface-variant">Amount shop owes suppliers</p>
				</article>
			{/if}
			<article class="rounded-card border border-outline-variant bg-surface p-gutter-md">
				<p class="text-label-sm font-semibold text-on-surface-variant uppercase">Pending Accounts</p>
				<p class="tabular-mono mt-1 text-mono-lg font-semibold text-primary">
					{summary.pendingCount}
				</p>
				<p class="mt-0.5 text-label-sm text-on-surface-variant">With non-zero running balance</p>
			</article>
			<article class="rounded-card border border-outline-variant bg-surface p-gutter-md">
				<p class="text-label-sm font-semibold text-on-surface-variant uppercase">Total Accounts</p>
				<p class="tabular-mono mt-1 text-mono-lg font-semibold text-on-surface">
					{summary.totalParties}
				</p>
				<p class="mt-0.5 text-label-sm text-on-surface-variant">{summary.settledCount} settled (₹0.00)</p>
			</article>
		</section>

		<!-- Search & Status Filter Bar -->
		<section class="flex flex-col justify-between gap-gutter-sm rounded-card border border-outline-variant bg-surface p-gutter-md sm:flex-row sm:items-center">
			<div class="relative flex-1 sm:max-w-md">
				<Search
					class="pointer-events-none absolute top-1/2 left-gutter-sm size-4 -translate-y-1/2 text-on-surface-variant"
					aria-hidden="true"
				/>
				<Input
					type="search"
					placeholder="Search by party name or phone…"
					class="rounded-sm pl-9"
					bind:value={query}
					oninput={() => (partyPage = 1)}
				/>
			</div>
			<div
				class="inline-flex rounded-sm border border-outline-variant bg-surface-container-low p-0.5"
				role="group"
				aria-label="Filter by balance status"
			>
				{#each [
					{ id: 'all', label: 'All' },
					{ id: 'pending', label: 'Pending Balance' },
					{ id: 'settled', label: 'Settled' }
				] as f (f.id)}
					<button
						type="button"
						aria-pressed={statusFilter === f.id}
						onclick={() => {
							statusFilter = f.id as PartyBalanceFilter;
							partyPage = 1;
						}}
						class="cursor-pointer rounded-sm px-gutter-sm py-1 text-label-sm font-semibold transition-colors {statusFilter ===
						f.id
							? 'bg-primary text-on-primary'
							: 'text-on-surface-variant hover:text-on-surface'}"
					>
						{f.label}
					</button>
				{/each}
			</div>
		</section>

		<!-- Party Ledger Table -->
		<section class="overflow-hidden rounded-card border border-outline-variant bg-surface">
			<div class="overflow-x-auto">
				<table class="w-full border-collapse text-left">
					<thead class="border-b border-outline-variant bg-surface-container-low">
						<tr>
							<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">Party</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">Type</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Debit (Dr)</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Credit (Cr)</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Current Balance</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Actions</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-outline-variant">
						{#if visibleParties.length === 0}
							<tr>
								<td colspan={6} class="px-gutter-lg py-gutter-xl text-center text-body-sm text-on-surface-variant">
									No {mode === 'creditors' ? 'creditors' : mode === 'debtors' ? 'debtors' : 'parties'} match the current filter. Click <strong>Add {mode === 'creditors' ? 'Creditor' : mode === 'debtors' ? 'Debtor' : 'Party'}</strong> above to create one.
								</td>
							</tr>
						{:else}
							{#each partyPageSlice.items as row (row.party.id)}
								{@const bal = row.currentBalanceMinor}
								<tr class="hover:bg-surface-container-low">
									<td class="px-gutter-md py-gutter-sm">
										<div class="text-body-md font-semibold text-on-surface">{row.party.name}</div>
										<div class="tabular-mono text-mono-sm text-on-surface-variant">
											{row.party.contact || 'No phone'}
										</div>
									</td>
									<td class="px-gutter-md py-gutter-sm">
										<Badge class="bg-surface-container text-on-surface-variant uppercase">
											{row.party.partyType}
										</Badge>
									</td>
									<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-sm text-on-surface">
										₹{formatMinorUnits(row.totalDebitMinor)}
									</td>
									<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-sm text-on-surface">
										₹{formatMinorUnits(row.totalCreditMinor)}
									</td>
									<td class="px-gutter-md py-gutter-sm text-right">
										{#if bal > 0}
											<div class="tabular-mono text-mono-md font-semibold text-success">
												₹{formatMinorUnits(bal)}
											</div>
											<div class="text-label-sm text-on-surface-variant">Receivable</div>
										{:else if bal < 0}
											<div class="tabular-mono text-mono-md font-semibold text-error">
												₹{formatMinorUnits(Math.abs(bal))}
											</div>
											<div class="text-label-sm text-on-surface-variant">Payable</div>
										{:else}
											<div class="tabular-mono text-mono-md font-semibold text-on-surface-variant">
												₹0.00
											</div>
											<div class="text-label-sm text-on-surface-variant">Settled</div>
										{/if}
									</td>
									<td class="px-gutter-md py-gutter-sm text-right">
										<div class="inline-flex flex-wrap items-center justify-end gap-1.5">
											{#if mode === 'debtors' || (mode === 'all' && (row.party.partyType !== 'supplier' || bal > 0))}
												<Button
													type="button"
													size="sm"
													variant="outline"
													class="rounded-sm"
													onclick={() => openEntryDialog(row, 'payment_in')}
												>
													<ArrowDownLeft class="size-3.5 text-success" /> Receive
												</Button>
											{/if}
											{#if mode === 'creditors' || (mode === 'all' && (row.party.partyType !== 'customer' || bal < 0))}
												<Button
													type="button"
													size="sm"
													variant="outline"
													class="rounded-sm"
													onclick={() => openEntryDialog(row, 'supplier_bill')}
												>
													<FileSpreadsheet class="size-3.5 text-primary" /> Add Bill
												</Button>
												<Button
													type="button"
													size="sm"
													variant="outline"
													class="rounded-sm"
													onclick={() => openEntryDialog(row, 'payment_out')}
												>
													<ArrowUpRight class="size-3.5 text-error" /> Pay
												</Button>
											{/if}
											<Button
												type="button"
												size="sm"
												variant="outline"
												class="rounded-sm"
												onclick={() => openStatement(row)}
											>
												<ReceiptText class="size-3.5" /> Statement
											</Button>
										</div>
									</td>
								</tr>
							{/each}
						{/if}
					</tbody>
				</table>
			</div>
			<PaginationBar
				totalItems={visibleParties.length}
				bind:page={partyPage}
				bind:pageSize={partyPageSize}
				pageSizes={[10, 15, 25, 50]}
				itemLabel="accounts"
			/>
		</section>
	</div>

	<!-- Add Party Dialog -->
	<Dialog bind:open={addOpen}>
		<DialogContent class="gap-gutter-md rounded-card sm:max-w-md">
			<DialogHeader>
				<DialogTitle class="font-heading text-headline-md">
					{mode === 'creditors'
						? 'Add Creditor (Supplier)'
						: mode === 'debtors'
							? 'Add Debtor (Customer)'
							: 'Add Party'}
				</DialogTitle>
				<DialogDescription class="text-body-sm text-on-surface-variant">
					Saved directly to the local SQLite ledger with exact integer paise balance.
				</DialogDescription>
			</DialogHeader>
			<form class="space-y-gutter-md" onsubmit={handleAddParty}>
				{#if addError}
					<div class="rounded-sm border border-error bg-error-container px-gutter-md py-gutter-sm text-body-sm text-on-error-container" role="alert">
						{addError}
					</div>
				{/if}
				<div class="space-y-gutter-xs">
					<Label for="party-add-name">Party Name</Label>
					<Input
						id="party-add-name"
						class="rounded-sm"
						placeholder={mode === 'creditors' ? 'e.g., Havells Electrical Distributors' : 'e.g., Karthik Builders'}
						bind:value={addName}
						maxlength={160}
						required
					/>
				</div>
				<div class="grid gap-gutter-sm sm:grid-cols-2">
					<div class="space-y-gutter-xs">
						<Label for="party-add-contact">Phone / Contact</Label>
						<Input
							id="party-add-contact"
							class="tabular-mono rounded-sm"
							placeholder="9876543210"
							bind:value={addContact}
							maxlength={160}
						/>
					</div>
					<div class="space-y-gutter-xs">
						<Label for="party-add-type">Account Type</Label>
						<select
							id="party-add-type"
							bind:value={addType}
							class="flex h-10 w-full rounded-sm border border-outline-variant bg-surface px-gutter-sm text-body-md text-on-surface focus:border-primary focus:outline-none"
						>
							<option value="customer">Customer (Debtor)</option>
							<option value="supplier">Supplier (Creditor)</option>
							<option value="both">Both</option>
						</select>
					</div>
				</div>
				<div class="space-y-gutter-xs">
					<Label for="party-add-opening">
						{addType === 'supplier' ? 'Opening Payable Owed to Supplier (₹)' : 'Opening Receivable Owed by Customer (₹)'}
					</Label>
					<Input
						id="party-add-opening"
						class="tabular-mono rounded-sm"
						inputmode="decimal"
						placeholder="0.00"
						bind:value={addOpeningRupees}
					/>
				</div>
				<div class="flex justify-end gap-gutter-sm pt-gutter-xs">
					<Button type="button" variant="outline" class="rounded-sm" onclick={() => (addOpen = false)}>
						Cancel
					</Button>
					<Button type="submit" class="rounded-sm" disabled={addSubmitting}>
						{addSubmitting ? 'Saving…' : 'Save Party'}
					</Button>
				</div>
			</form>
		</DialogContent>
	</Dialog>

	<!-- Payment / Supplier Bill Dialog -->
	<Dialog bind:open={entryOpen}>
		<DialogContent class="gap-gutter-md rounded-card sm:max-w-md">
			{#if entryTarget}
				<DialogHeader>
					<DialogTitle class="font-heading text-headline-md">
						{#if entryKind === 'payment_in'}
							Receive Payment from {entryTarget.party.name}
						{:else if entryKind === 'payment_out'}
							Pay Supplier · {entryTarget.party.name}
						{:else}
							Record Supplier Purchase Bill · {entryTarget.party.name}
						{/if}
					</DialogTitle>
					<DialogDescription class="text-body-sm text-on-surface-variant">
						Append-only ledger entry — updates running balance atomically in SQLite.
					</DialogDescription>
				</DialogHeader>
				<form class="space-y-gutter-md" onsubmit={handleSubmitEntry}>
					{#if entryError}
						<div class="rounded-sm border border-error bg-error-container px-gutter-md py-gutter-sm text-body-sm text-on-error-container" role="alert">
							{entryError}
						</div>
					{/if}
					<div class="space-y-gutter-xs">
						<Label for="entry-amount">Amount (₹)</Label>
						<Input
							id="entry-amount"
							class="tabular-mono rounded-sm"
							inputmode="decimal"
							placeholder="0.00"
							bind:value={entryAmountRupees}
							required
						/>
					</div>
					{#if entryKind === 'supplier_bill'}
						<div class="space-y-gutter-xs">
							<Label for="entry-ref">Supplier Invoice / Bill Reference</Label>
							<Input
								id="entry-ref"
								class="tabular-mono rounded-sm"
								placeholder="e.g., SUP-INV-2026-045"
								maxlength={120}
								bind:value={entryReference}
							/>
						</div>
					{:else}
						<div class="space-y-gutter-xs">
							<Label for="entry-method">Payment Method</Label>
							<select
								id="entry-method"
								bind:value={entryMethod}
								class="flex h-10 w-full rounded-sm border border-outline-variant bg-surface px-gutter-sm text-body-md text-on-surface focus:border-primary focus:outline-none"
							>
								<option value="Cash">Cash</option>
								<option value="UPI">UPI</option>
								<option value="Bank Transfer">Bank Transfer (NEFT / IMPS)</option>
								<option value="Cheque">Cheque</option>
							</select>
						</div>
					{/if}
					<div class="flex justify-end gap-gutter-sm pt-gutter-xs">
						<Button type="button" variant="outline" class="rounded-sm" onclick={() => (entryOpen = false)}>
							Cancel
						</Button>
						<Button type="submit" class="rounded-sm" disabled={entrySubmitting}>
							{entrySubmitting ? 'Posting…' : 'Post Entry'}
						</Button>
					</div>
				</form>
			{/if}
		</DialogContent>
	</Dialog>

	<!-- Party Account Statement Dialog -->
	<Dialog bind:open={statementOpen}>
		<DialogContent class="max-h-[85dvh] gap-gutter-md overflow-y-auto rounded-card sm:max-w-3xl">
			{#if statementTarget}
				<DialogHeader>
					<div class="flex flex-wrap items-center justify-between gap-gutter-sm pr-6">
						<div>
							<DialogTitle class="font-heading text-headline-md">
								Account Statement · {statementTarget.party.name}
							</DialogTitle>
							<DialogDescription class="text-body-sm text-on-surface-variant">
								Complete append-only debit & credit history.
							</DialogDescription>
						</div>
						<Button type="button" size="sm" variant="outline" class="rounded-sm" onclick={handlePrintStatement}>
							<Printer class="size-4" /> Print Statement
						</Button>
					</div>
				</DialogHeader>

				<div class="overflow-x-auto rounded-sm border border-outline-variant">
					<table class="w-full border-collapse text-left text-body-sm">
						<thead class="border-b border-outline-variant bg-surface-container-low">
							<tr>
								<th class="px-gutter-sm py-2 text-label-sm font-semibold text-on-surface-variant uppercase">Date</th>
								<th class="px-gutter-sm py-2 text-label-sm font-semibold text-on-surface-variant uppercase">Entry</th>
								<th class="px-gutter-sm py-2 text-label-sm font-semibold text-on-surface-variant uppercase">Reference</th>
								<th class="px-gutter-sm py-2 text-right text-label-sm font-semibold text-on-surface-variant uppercase">Debit</th>
								<th class="px-gutter-sm py-2 text-right text-label-sm font-semibold text-on-surface-variant uppercase">Credit</th>
								<th class="px-gutter-sm py-2 text-right text-label-sm font-semibold text-on-surface-variant uppercase">Balance</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-outline-variant">
							{#if statementLoading}
								<tr>
									<td colspan={6} class="px-gutter-md py-gutter-lg text-center text-on-surface-variant">
										Loading ledger entries…
									</td>
								</tr>
							{:else if statementEntries.length === 0}
								<tr>
									<td colspan={6} class="px-gutter-md py-gutter-lg text-center text-on-surface-variant">
										No ledger entries recorded for this party yet.
									</td>
								</tr>
							{:else}
								{#each statementPageSlice.items as entry (entry.id)}
									<tr>
										<td class="tabular-mono px-gutter-sm py-2 text-mono-sm text-on-surface-variant">
											{formatInvoiceDate(entry.createdAt)}
										</td>
										<td class="px-gutter-sm py-2 font-medium text-on-surface">
											{ledgerRefLabel(entry.refType)}
										</td>
										<td class="tabular-mono px-gutter-sm py-2 text-mono-sm text-on-surface-variant">
											{entry.refId.slice(0, 18)}
										</td>
										<td class="tabular-mono px-gutter-sm py-2 text-right text-mono-sm text-on-surface">
											{entry.debitMinor > 0 ? `₹${formatMinorUnits(entry.debitMinor)}` : '—'}
										</td>
										<td class="tabular-mono px-gutter-sm py-2 text-right text-mono-sm text-on-surface">
											{entry.creditMinor > 0 ? `₹${formatMinorUnits(entry.creditMinor)}` : '—'}
										</td>
										<td class="tabular-mono px-gutter-sm py-2 text-right text-mono-sm font-semibold {entry.runningBalanceMinor >= 0 ? 'text-success' : 'text-error'}">
											{entry.runningBalanceMinor < 0 ? '-' : ''}₹{formatMinorUnits(Math.abs(entry.runningBalanceMinor))}
										</td>
									</tr>
								{/each}
							{/if}
						</tbody>
					</table>
					<PaginationBar
						totalItems={statementEntries.length}
						bind:page={statementPage}
						bind:pageSize={statementPageSize}
						pageSizes={[10, 15, 25, 50]}
						itemLabel="entries"
					/>
				</div>
			{/if}
		</DialogContent>
	</Dialog>
</AppShell>
