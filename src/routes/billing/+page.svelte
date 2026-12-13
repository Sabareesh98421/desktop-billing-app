<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Plus from '@lucide/svelte/icons/plus';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import ScanBarcode from '@lucide/svelte/icons/scan-barcode';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import UserSearch from '@lucide/svelte/icons/user-search';
	import AppShell from '$lib/components/app-shell.svelte';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import type { Invoice, InvoiceTaxMode, Party, Product, TaxSettings } from '$lib/domain';
	import {
		createInvoice,
		createParty,
		listInvoices,
		listParties,
		reverseInvoice
	} from '$lib/features/billing';
	import { formatMinorUnits, formatTaxRate, listProducts } from '$lib/features/inventory';
	import {
		calculateGstBreakdown,
		defaultTaxSettings,
		getTaxSettings
	} from '$lib/features/settings';

	interface CartLine {
		product: Product;
		quantity: number;
	}

	const invoiceDateLabel = new Intl.DateTimeFormat('en-IN', {
		day: 'numeric',
		month: 'short',
		year: 'numeric'
	}).format(new Date());

	let products = $state<Product[]>([]);
	let parties = $state<Party[]>([]);
	let invoices = $state<Invoice[]>([]);
	let taxSettings = $state<TaxSettings>(defaultTaxSettings());

	let selectedPartyId = $state('');
	let newCustomerName = $state('');
	let showQuickAddParty = $state(false);
	let taxMode = $state<InvoiceTaxMode>('intra-state');
	let productQuery = $state('');
	let searchFocused = $state(false);
	let activeResultIndex = $state(0);
	let searchInput = $state<HTMLInputElement | null>(null);
	let cart = $state<CartLine[]>([]);
	let expandedLineId = $state<string | null>(null);

	let loading = $state(true);
	let submitting = $state(false);
	let addingWalkIn = $state(false);
	let reversingId = $state<string | null>(null);
	let errorMessage = $state('');
	let successMessage = $state('');
	let undoRemoved = $state<{ line: CartLine; timer: ReturnType<typeof setTimeout> } | null>(null);

	let hasStockError = $derived(cart.some((item) => item.quantity > item.product.stockOnHand));

	let reversedInvoiceIds = $derived(
		new Set(invoices.map((i) => i.reversalOfId).filter((id): id is string => Boolean(id)))
	);

	let matchingProducts = $derived.by(() => {
		const q = productQuery.trim().toLowerCase();
		if (!q && !searchFocused) return [];
		const matches = products.filter(
			(p) => !q || p.sku.toLowerCase().includes(q) || p.name.toLowerCase().includes(q)
		);
		if (q) {
			matches.sort((a, b) => {
				const aExact = a.sku.toLowerCase() === q ? 0 : 1;
				const bExact = b.sku.toLowerCase() === q ? 0 : 1;
				return aExact - bExact;
			});
		}
		return matches.slice(0, 8);
	});

	let totals = $derived.by(() => {
		let taxable = 0;
		let sgst = 0;
		let cgst = 0;
		let igst = 0;
		let total = 0;
		for (const item of cart) {
			const g = lineBreakdown(item);
			taxable += g.taxableMinor;
			sgst += g.sgstMinor;
			cgst += g.cgstMinor;
			igst += g.igstMinor;
			total += g.totalMinor;
		}
		return { taxable, sgst, cgst, igst, total };
	});

	onMount(() => {
		void loadAll();
	});

	onDestroy(() => {
		if (undoRemoved) clearTimeout(undoRemoved.timer);
	});

	async function loadAll() {
		loading = true;
		errorMessage = '';
		const [prodRes, partyRes, invRes, taxRes] = await Promise.all([
			listProducts(),
			listParties(),
			listInvoices(),
			getTaxSettings()
		]);
		loading = false;
		if (!prodRes.ok || !partyRes.ok || !invRes.ok || !taxRes.ok) {
			errorMessage = 'Local billing service is unavailable. Please reopen the desktop application.';
			return;
		}
		products = prodRes.data;
		parties = partyRes.data;
		invoices = invRes.data;
		taxSettings = taxRes.data;
		if (!selectedPartyId && parties.length > 0) selectedPartyId = parties[0].id;
	}

	async function quickAddCustomer() {
		const name = newCustomerName.trim();
		if (!name) return;
		errorMessage = '';
		const res = await createParty({
			name,
			partyType: 'customer',
			contact: '',
			openingBalanceMinor: 0
		});
		if (!res.ok) {
			errorMessage = res.error.message;
			return;
		}
		parties = [...parties, res.data];
		selectedPartyId = res.data.id;
		newCustomerName = '';
		showQuickAddParty = false;
	}

	function addToCart(product: Product) {
		productQuery = '';
		searchFocused = false;
		activeResultIndex = 0;
		if (product.stockOnHand <= 0) {
			errorMessage = `${product.name} is out of stock. Add stock in Inventory first.`;
			return;
		}
		errorMessage = '';
		const existing = cart.find((c) => c.product.id === product.id);
		if (existing) {
			if (existing.quantity < product.stockOnHand) {
				cart = cart.map((c) =>
					c.product.id === product.id ? { ...c, quantity: c.quantity + 1 } : c
				);
			} else {
				errorMessage = `Only ${product.stockOnHand} ${product.unit} available in stock for ${product.name}.`;
			}
			return;
		}
		cart = [...cart, { product, quantity: 1 }];
	}

	async function useWalkInCustomer() {
		if (loading || addingWalkIn) return;
		const existing = parties.find((p) => p.name.toLowerCase() === 'walk-in customer');
		if (existing) {
			selectedPartyId = existing.id;
			showQuickAddParty = false;
			return;
		}
		addingWalkIn = true;
		const res = await createParty({
			name: 'Walk-in customer',
			partyType: 'customer',
			contact: '',
			openingBalanceMinor: 0
		});
		addingWalkIn = false;
		if (!res.ok) {
			errorMessage = res.error.message;
			return;
		}
		parties = [...parties, res.data];
		selectedPartyId = res.data.id;
		showQuickAddParty = false;
	}

	function syncQuantityLive(productId: string, rawQty: string) {
		const trimmed = rawQty.trim();
		if (trimmed === '') return;
		const parsed = Number(trimmed);
		if (!Number.isSafeInteger(parsed) || parsed <= 0) return;
		errorMessage = '';
		cart = cart.map((c) => (c.product.id === productId ? { ...c, quantity: parsed } : c));
	}

	function commitQuantity(productId: string, rawQty: string, inputEl: HTMLInputElement) {
		const item = cart.find((c) => c.product.id === productId);
		if (!item) return;
		const parsed = Number(rawQty.trim());
		if (!Number.isSafeInteger(parsed) || parsed <= 0) {
			inputEl.value = String(item.quantity);
			return;
		}
		errorMessage = '';
		cart = cart.map((c) => (c.product.id === productId ? { ...c, quantity: parsed } : c));
	}

	function removeFromCart(productId: string) {
		const removed = cart.find((c) => c.product.id === productId);
		cart = cart.filter((c) => c.product.id !== productId);
		if (expandedLineId === productId) expandedLineId = null;
		if (!removed) return;
		if (undoRemoved) clearTimeout(undoRemoved.timer);
		const timer = setTimeout(() => {
			undoRemoved = null;
		}, 5000);
		undoRemoved = { line: removed, timer };
	}

	function undoRemove() {
		if (!undoRemoved) return;
		clearTimeout(undoRemoved.timer);
		const line = undoRemoved.line;
		undoRemoved = null;
		if (!cart.some((c) => c.product.id === line.product.id)) {
			cart = [...cart, line];
		}
	}

	async function handleSaveInvoice() {
		if (submitting || loading) return;
		errorMessage = '';
		successMessage = '';
		if (!selectedPartyId) {
			errorMessage = 'Select or add a customer before saving an invoice.';
			return;
		}
		if (cart.length === 0) {
			errorMessage = 'Add at least one product to the billing counter.';
			return;
		}
		if (hasStockError) {
			errorMessage = 'Adjust highlighted line quantities to available stock before saving.';
			return;
		}
		submitting = true;
		const res = await createInvoice({
			partyId: selectedPartyId,
			taxMode,
			lines: cart.map((c) => ({ productId: c.product.id, quantity: c.quantity }))
		});
		submitting = false;
		if (!res.ok) {
			errorMessage = res.error.message;
			return;
		}
		if (undoRemoved) {
			clearTimeout(undoRemoved.timer);
			undoRemoved = null;
		}
		cart = [];
		expandedLineId = null;
		taxMode = 'intra-state';
		await loadAll();
		if (!errorMessage) {
			successMessage = `Invoice saved (₹${formatMinorUnits(res.data.grandTotalMinor)}). Stock & ledger updated.`;
		}
	}

	async function handleReverse(invoiceId: string) {
		if (reversingId) return;
		reversingId = invoiceId;
		errorMessage = '';
		successMessage = '';
		const res = await reverseInvoice(invoiceId);
		if (!res.ok) {
			reversingId = null;
			errorMessage = res.error.message;
			return;
		}
		await loadAll();
		reversingId = null;
		if (!errorMessage) {
			successMessage = 'Invoice reversed — stock restored and credit entry posted.';
		}
	}

	function handleKeys(event: KeyboardEvent) {
		if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
		const target = event.target as HTMLElement | null;
		if (target?.id === 'quick-agent-input' || target?.hasAttribute('data-global-search')) return;
		if (event.key === 'F2') {
			event.preventDefault();
			searchFocused = true;
			searchInput?.focus();
		} else if (event.key === 'F9') {
			event.preventDefault();
			void handleSaveInvoice();
		}
	}

	function handleSearchFocusOut(event: FocusEvent) {
		const container = event.currentTarget as HTMLElement | null;
		if (!container?.contains(event.relatedTarget as Node | null)) {
			searchFocused = false;
		}
	}

	function lineBreakdown(item: CartLine) {
		const effectiveRate = taxMode === 'none' ? 0 : item.product.taxRateBps;
		return calculateGstBreakdown(
			item.product.unitPriceMinor * item.quantity,
			effectiveRate,
			taxMode === 'inter-state',
			taxSettings
		);
	}
</script>

<svelte:head>
	<title>Billing Counter · Desktop Billing</title>
</svelte:head>
<svelte:window onkeydown={handleKeys} />

<AppShell title="Billing Counter" subtitle="Keyboard-first invoicing" currentPath="/billing">
	<div class="flex flex-col gap-gutter-md">
		<!-- Stitch Page Header -->
		<div class="flex flex-wrap items-center justify-between gap-gutter-md">
			<div class="flex flex-wrap items-center gap-gutter-sm">
				<h1 class="font-heading text-headline-lg font-bold text-on-surface">Billing Counter</h1>
				<span class="tabular-mono rounded-sm bg-surface-container px-gutter-sm py-0.5 text-mono-sm text-on-surface-variant">
					NEW · {taxMode === 'intra-state' ? 'GST' : taxMode === 'inter-state' ? 'IGST' : 'NON-GST'}
				</span>
			</div>

			<div class="flex flex-wrap items-center gap-gutter-md">
				<!-- Compact 3-way Tax Mode Toggle (crisp contrast) -->
				<div
					class="inline-flex rounded-sm border border-outline-variant bg-surface p-0.5"
					role="group"
					aria-label="Invoice tax mode"
				>
					{#each [
						{ id: 'intra-state', label: 'GST (SGST+CGST)' },
						{ id: 'inter-state', label: 'IGST' },
						{ id: 'none', label: 'Non-GST' }
					] as mode (mode.id)}
						<button
							type="button"
							aria-pressed={taxMode === mode.id}
							onclick={() => (taxMode = mode.id as InvoiceTaxMode)}
							class="cursor-pointer rounded-sm px-gutter-sm py-1 text-label-sm font-semibold transition-colors {taxMode ===
							mode.id
								? 'bg-primary text-on-primary'
								: 'text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface'}"
						>
							{mode.label}
						</button>
					{/each}
				</div>

				<span class="hidden text-body-sm text-on-surface-variant lg:inline">
					<kbd class="tabular-mono rounded-sm border border-outline-variant bg-surface-container px-1.5 py-0.5 text-mono-sm">F2</kbd>
					Add item
					<span class="mx-1.5">·</span>
					<kbd class="tabular-mono rounded-sm border border-outline-variant bg-surface-container px-1.5 py-0.5 text-mono-sm">F9</kbd>
					Save invoice
				</span>
			</div>
		</div>

		{#if errorMessage}
			<div class="rounded-card border border-error bg-error-container p-gutter-md text-body-sm text-on-error-container" role="alert">
				{errorMessage}
			</div>
		{/if}
		{#if successMessage}
			<div class="rounded-card border border-success bg-success-container p-gutter-md text-body-sm text-on-success-container" role="status">
				{successMessage}
			</div>
		{/if}

		<!-- Stitch Top Full-Width Strip: Customer / Party + Terms + Date -->
		<section
			aria-label="Customer details"
			class="flex flex-col justify-between gap-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-md md:flex-row md:items-end"
		>
			<div class="flex-1 space-y-gutter-xs">
				<div class="flex items-center justify-between gap-gutter-sm">
					<Label for={showQuickAddParty ? 'quick-party' : 'party-select'} class="text-label-lg font-semibold text-on-surface">
						Customer / Party
					</Label>
					<div class="flex items-center gap-gutter-md">
						{#if !selectedPartyId && !showQuickAddParty}
							<button
								type="button"
								disabled={loading || addingWalkIn}
								onclick={useWalkInCustomer}
								class="cursor-pointer text-label-sm font-semibold text-on-surface-variant hover:text-primary hover:underline disabled:opacity-50"
							>
								{addingWalkIn ? 'Adding Walk-in…' : 'Use Walk-in customer'}
							</button>
						{/if}
						<button
							type="button"
							onclick={() => (showQuickAddParty = !showQuickAddParty)}
							class="cursor-pointer text-label-sm font-semibold text-primary hover:underline"
						>
							{showQuickAddParty ? 'Cancel new customer' : '+ New customer'}
						</button>
					</div>
				</div>

				{#if showQuickAddParty}
					<form
						class="flex gap-gutter-xs"
						onsubmit={(e) => {
							e.preventDefault();
							void quickAddCustomer();
						}}
					>
						<Input
							id="quick-party"
							class="rounded-sm"
							placeholder="Enter customer / clinic / store name…"
							bind:value={newCustomerName}
						/>
						<Button type="submit" size="sm" class="min-h-10 rounded-sm">
							<Plus class="size-4" /> Add
						</Button>
					</form>
				{:else}
					<div class="relative">
						<UserSearch
							class="pointer-events-none absolute top-1/2 left-gutter-sm size-4 -translate-y-1/2 text-on-surface-variant"
							aria-hidden="true"
						/>
						<select
							id="party-select"
							bind:value={selectedPartyId}
							class="flex h-10 w-full rounded-sm border border-outline-variant bg-surface pr-gutter-md pl-9 text-body-md text-on-surface focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
						>
							<option value="">Select customer…</option>
							{#each parties as party (party.id)}
								<option value={party.id}>{party.name}</option>
							{/each}
						</select>
					</div>
				{/if}
			</div>

			<div class="flex shrink-0 items-center gap-gutter-lg">
				<div>
					<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">Terms</span>
					<span class="text-body-md text-on-surface">Immediate / Cash</span>
				</div>
				<div>
					<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">Invoice Date</span>
					<span class="tabular-mono text-mono-sm text-on-surface">{invoiceDateLabel}</span>
				</div>
			</div>
		</section>

		<!-- Stitch Full-Width Line-Item Entry & Table -->
		<section
			aria-label="Invoice line items"
			class="rounded-card border border-outline-variant bg-surface"
		>
			<div
				class="flex flex-col gap-gutter-xs rounded-t-card border-b border-outline-variant bg-surface-container-low p-gutter-md"
				onfocusout={handleSearchFocusOut}
			>
				<div class="flex items-center justify-between gap-gutter-sm">
					<Label for="counter-search" class="text-label-lg font-semibold text-on-surface">
						Add line item
					</Label>
					<span class="tabular-mono text-mono-sm text-on-surface-variant">
						Press F2 to focus · Enter to add
					</span>
				</div>

				<div class="relative">
					<ScanBarcode
						class="pointer-events-none absolute top-1/2 left-gutter-sm size-4 -translate-y-1/2 text-on-surface-variant"
						aria-hidden="true"
					/>
					<Input
						bind:ref={searchInput}
						id="counter-search"
						type="search"
						role="combobox"
						aria-expanded={searchFocused}
						aria-controls="counter-search-results"
						aria-autocomplete="list"
						placeholder="Scan barcode or type product name / SKU…"
						class="rounded-sm bg-surface pl-9"
						bind:value={productQuery}
						onfocus={() => {
							searchFocused = true;
							activeResultIndex = 0;
						}}
						oninput={() => {
							searchFocused = true;
							activeResultIndex = 0;
						}}
						onkeydown={(e) => {
							if (e.key === 'ArrowDown' && matchingProducts.length > 0) {
								e.preventDefault();
								searchFocused = true;
								activeResultIndex = (activeResultIndex + 1) % matchingProducts.length;
							} else if (e.key === 'ArrowUp' && matchingProducts.length > 0) {
								e.preventDefault();
								searchFocused = true;
								activeResultIndex = (activeResultIndex - 1 + matchingProducts.length) % matchingProducts.length;
							} else if (e.key === 'Enter' && matchingProducts.length > 0) {
								e.preventDefault();
								addToCart(matchingProducts[activeResultIndex] ?? matchingProducts[0]);
							} else if (e.key === 'Escape') {
								searchFocused = false;
							}
						}}
					/>

					{#if searchFocused}
						<div
							id="counter-search-results"
							role="listbox"
							aria-label="Matching products"
							class="absolute inset-x-0 top-full z-40 mt-1 overflow-hidden rounded-sm border border-outline-variant bg-surface shadow-sm"
						>
							{#if matchingProducts.length === 0}
								<div class="flex items-center justify-between gap-gutter-sm px-gutter-md py-gutter-sm text-body-sm text-on-surface-variant">
									<span>
										{productQuery.trim()
											? `No products matching "${productQuery.trim()}".`
											: 'No products in inventory yet.'}
									</span>
									<a href="/" class="text-label-sm font-semibold text-primary hover:underline">
										Open Inventory →
									</a>
								</div>
							{:else}
								<div class="divide-y divide-outline-variant">
									{#each matchingProducts as p, idx (p.id)}
										<button
											type="button"
											role="option"
											aria-selected={idx === activeResultIndex}
											onclick={() => addToCart(p)}
											class="flex w-full cursor-pointer items-center justify-between gap-gutter-md px-gutter-md py-2 text-left text-body-sm transition-colors hover:bg-surface-container-low {idx ===
											activeResultIndex
												? 'bg-primary-tint/50'
												: ''} {p.stockOnHand <= 0 ? 'opacity-65' : ''}"
										>
											<div class="min-w-0">
												<span class="font-semibold text-on-surface">{p.name}</span>
												<span class="tabular-mono ml-2 text-mono-sm text-on-surface-variant">{p.sku}</span>
											</div>
											<div class="tabular-mono flex shrink-0 items-center gap-gutter-md text-mono-sm">
												<span class="text-on-surface">₹{formatMinorUnits(p.unitPriceMinor)}</span>
												<span class={p.stockOnHand > 0 ? 'text-success' : 'text-error'}>
													{p.stockOnHand > 0 ? `${p.stockOnHand} in stock` : 'Out of stock'}
												</span>
											</div>
										</button>
									{/each}
								</div>
							{/if}
						</div>
					{/if}
				</div>
			</div>

			<!-- Line Items Table (Stitch full-width columns) -->
			<div class="overflow-x-auto">
				<table class="w-full border-collapse text-left">
					<thead class="border-b border-outline-variant bg-surface-container-low">
						<tr>
							<th scope="col" class="w-10 px-gutter-sm py-gutter-sm"><span class="sr-only">Details</span></th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">Product</th>
							<th scope="col" class="w-28 px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Qty</th>
							<th scope="col" class="w-32 px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Unit Price</th>
							<th scope="col" class="w-24 px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">GST</th>
							<th scope="col" class="w-36 px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Line Total</th>
							<th scope="col" class="w-12 px-gutter-sm py-gutter-sm"><span class="sr-only">Remove</span></th>
						</tr>
					</thead>
					<tbody class="divide-y divide-outline-variant">
						{#if cart.length === 0}
							<tr>
								<td colspan={7} class="px-gutter-lg py-gutter-xl text-center text-body-sm text-on-surface-variant">
									Scan a barcode or press <kbd class="tabular-mono rounded-sm border border-outline-variant bg-surface-container px-1.5 py-0.5 text-mono-sm">F2</kbd> to add your first line item.
								</td>
							</tr>
						{:else}
							{#each cart as item (item.product.id)}
								{@const bd = lineBreakdown(item)}
								{@const isOpen = expandedLineId === item.product.id}
								{@const overStock = item.quantity > item.product.stockOnHand}
								<tr
									class="transition-colors {overStock
										? 'bg-error-container/20 hover:bg-error-container/30'
										: 'hover:bg-surface-container-low'}"
								>
									<td class="px-gutter-sm py-gutter-sm text-center">
										<button
											type="button"
											aria-expanded={isOpen}
											aria-label={`Tax details for ${item.product.name}`}
											onclick={() => (expandedLineId = isOpen ? null : item.product.id)}
											class="inline-flex size-7 cursor-pointer items-center justify-center rounded-sm text-on-surface-variant hover:bg-surface-container hover:text-on-surface"
										>
											<ChevronRight
												class="size-4 transition-transform duration-150 {isOpen ? 'rotate-90' : ''}"
												aria-hidden="true"
											/>
										</button>
									</td>
									<td class="px-gutter-md py-gutter-sm">
										<div class="text-body-md font-semibold text-on-surface">{item.product.name}</div>
										<div class="mt-0.5 flex flex-wrap items-center gap-gutter-sm">
											<span class="tabular-mono text-mono-sm text-on-surface-variant">
												{item.product.sku} · Stock: {item.product.stockOnHand} {item.product.unit}
											</span>
											{#if overStock}
												<span
													id={`stock-err-${item.product.id}`}
													role="alert"
													class="inline-flex items-center gap-1 text-body-sm font-medium text-error"
												>
													<TriangleAlert class="size-3.5" aria-hidden="true" />
													Only {item.product.stockOnHand} {item.product.unit} in stock (requested {item.quantity})
												</span>
											{/if}
										</div>
									</td>
									<td class="px-gutter-md py-gutter-sm text-right">
										<input
											type="number"
											min={1}
											aria-invalid={overStock}
											aria-describedby={overStock ? `stock-err-${item.product.id}` : undefined}
											aria-label={`Quantity for ${item.product.name}`}
											class="tabular-mono ml-auto h-8 w-20 rounded-sm border bg-surface px-2 text-right text-mono-md focus:ring-1 focus:outline-none {overStock
												? 'border-error text-error focus:border-error focus:ring-error'
												: 'border-outline-variant text-on-surface focus:border-primary focus:ring-primary'}"
											value={item.quantity}
											oninput={(e) => syncQuantityLive(item.product.id, e.currentTarget.value)}
											onchange={(e) => commitQuantity(item.product.id, e.currentTarget.value, e.currentTarget)}
											onblur={(e) => commitQuantity(item.product.id, e.currentTarget.value, e.currentTarget)}
										/>
									</td>
									<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-md text-on-surface">
										₹{formatMinorUnits(item.product.unitPriceMinor)}
									</td>
									<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-sm text-on-surface-variant">
										{taxMode === 'none' ? '0%' : formatTaxRate(item.product.taxRateBps)}
									</td>
									<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-md font-semibold text-on-surface">
										₹{formatMinorUnits(bd.totalMinor)}
									</td>
									<td class="px-gutter-sm py-gutter-sm text-center">
										<button
											type="button"
											aria-label={`Remove ${item.product.name}`}
											onclick={() => removeFromCart(item.product.id)}
											class="inline-flex size-8 cursor-pointer items-center justify-center rounded-sm text-on-surface-variant hover:bg-error-container hover:text-error"
										>
											<Trash2 class="size-4" aria-hidden="true" />
										</button>
									</td>
								</tr>
								{#if isOpen}
									<tr class="bg-surface-container-low">
										<td colspan={7} class="px-gutter-xl py-gutter-sm text-body-sm text-on-surface-variant">
											<div class="tabular-mono flex flex-wrap items-center gap-gutter-lg text-mono-sm">
												<span>Taxable: ₹{formatMinorUnits(bd.taxableMinor)}</span>
												{#if taxMode === 'intra-state'}
													<span>SGST: +₹{formatMinorUnits(bd.sgstMinor)}</span>
													<span>CGST: +₹{formatMinorUnits(bd.cgstMinor)}</span>
												{:else if taxMode === 'inter-state'}
													<span>IGST: +₹{formatMinorUnits(bd.igstMinor)}</span>
												{:else}
													<span>Non-GST Bill (₹0.00 tax)</span>
												{/if}
											</div>
										</td>
									</tr>
								{/if}
							{/each}
						{/if}
					</tbody>
				</table>
			</div>
		</section>

		<!-- Recent Invoices (with append-only Reversal) -->
		<section class="overflow-hidden rounded-card border border-outline-variant bg-surface">
			<div class="border-b border-outline-variant px-gutter-lg py-gutter-md">
				<h2 class="font-heading text-headline-md font-semibold text-on-surface">Recent Invoices</h2>
			</div>
			<div class="overflow-x-auto">
				<table class="w-full border-collapse text-left">
					<thead class="border-b border-outline-variant bg-surface-container-low">
						<tr>
							<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">Customer</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">Status</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Total</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Action</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-outline-variant">
						{#if invoices.length === 0}
							<tr>
								<td colspan={4} class="px-gutter-lg py-gutter-lg text-center text-body-sm text-on-surface-variant">
									No invoices posted yet.
								</td>
							</tr>
						{:else}
							{#each invoices as inv (inv.id)}
								<tr class="hover:bg-surface-container-low">
									<td class="px-gutter-md py-gutter-sm text-body-md font-medium text-on-surface">{inv.partyName}</td>
									<td class="px-gutter-md py-gutter-sm">
										{#if reversedInvoiceIds.has(inv.id)}
											<Badge class="bg-warning-container text-on-warning-container">Reversed</Badge>
										{:else if inv.reversalOfId}
											<Badge class="bg-error-container text-on-error-container">Reversal Entry</Badge>
										{:else}
											<Badge class="bg-success-container text-on-success-container">{inv.status}</Badge>
										{/if}
									</td>
									<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-md font-semibold text-on-surface">
										₹{formatMinorUnits(inv.grandTotalMinor)}
									</td>
									<td class="px-gutter-md py-gutter-sm text-right">
										{#if inv.status === 'posted' && !inv.reversalOfId && !reversedInvoiceIds.has(inv.id)}
											<Button
												type="button"
												size="sm"
												variant="outline"
												class="rounded-sm"
												disabled={reversingId === inv.id}
												onclick={() => handleReverse(inv.id)}
											>
												<RotateCcw class="size-4" /> {reversingId === inv.id ? 'Reversing…' : 'Reverse'}
											</Button>
										{/if}
									</td>
								</tr>
							{/each}
						{/if}
					</tbody>
				</table>
			</div>
		</section>
	</div>

	<!-- Stitch Sticky Bottom Totals Footer -->
	{#snippet footer()}
		<div class="flex flex-wrap items-center justify-between gap-gutter-md" aria-label="Live invoice totals">
			<div class="flex flex-wrap items-center gap-gutter-xl">
				<div>
					<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">Subtotal</span>
					<span class="tabular-mono text-mono-md text-on-surface">₹{formatMinorUnits(totals.taxable)}</span>
				</div>
				{#if taxMode === 'intra-state'}
					<div>
						<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">SGST + CGST</span>
						<span class="tabular-mono text-mono-md text-on-surface">
							₹{formatMinorUnits(totals.sgst + totals.cgst)}
						</span>
					</div>
				{:else if taxMode === 'inter-state'}
					<div>
						<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">IGST</span>
						<span class="tabular-mono text-mono-md text-on-surface">₹{formatMinorUnits(totals.igst)}</span>
					</div>
				{:else}
					<div>
						<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">Tax</span>
						<span class="tabular-mono text-mono-md text-on-surface-variant">Non-GST</span>
					</div>
				{/if}
				<div>
					<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">Total</span>
					<span class="tabular-mono text-mono-lg font-semibold text-on-surface">
						₹{formatMinorUnits(totals.total)}
					</span>
				</div>
			</div>
			<Button
				type="button"
				class="min-h-10 rounded-sm px-gutter-lg"
				disabled={submitting || loading}
				onclick={handleSaveInvoice}
			>
				<span>{submitting ? 'Saving…' : 'Save Invoice'}</span>
				<kbd class="tabular-mono ml-1 rounded-sm bg-primary-container px-1.5 py-0.5 text-mono-sm text-on-primary-container">F9</kbd>
			</Button>
		</div>
	{/snippet}

	<!-- Stitch Reversible Undo Toast -->
	{#if undoRemoved}
		<div
			role="status"
			aria-live="polite"
			class="fixed bottom-20 left-1/2 z-50 flex -translate-x-1/2 items-center gap-gutter-md rounded-card bg-inverse-surface px-gutter-md py-gutter-sm text-body-sm text-inverse-on-surface shadow-sm"
		>
			<span>Removed {undoRemoved.line.product.name}</span>
			<button
				type="button"
				onclick={undoRemove}
				class="cursor-pointer text-label-lg font-semibold text-primary-tint hover:underline"
			>
				Undo
			</button>
		</div>
	{/if}
</AppShell>
