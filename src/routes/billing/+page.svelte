<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import Plus from '@lucide/svelte/icons/plus';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import Search from '@lucide/svelte/icons/search';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import AppShell from '$lib/components/app-shell.svelte';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import {
		Table,
		TableBody,
		TableCell,
		TableHead,
		TableHeader,
		TableRow
	} from '$lib/components/ui/table';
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

	let products = $state<Product[]>([]);
	let parties = $state<Party[]>([]);
	let invoices = $state<Invoice[]>([]);
	let taxSettings = $state<TaxSettings>(defaultTaxSettings());

	let selectedPartyId = $state('');
	let newCustomerName = $state('');
	let taxMode = $state<InvoiceTaxMode>('intra-state');
	let productQuery = $state('');
	let searchInput = $state<HTMLInputElement | null>(null);
	let cart = $state<CartLine[]>([]);

	let loading = $state(true);
	let submitting = $state(false);
	let reversingId = $state<string | null>(null);
	let errorMessage = $state('');
	let successMessage = $state('');
	let undoRemoved = $state<{ line: CartLine; timer: ReturnType<typeof setTimeout> } | null>(null);

	let reversedInvoiceIds = $derived(
		new Set(invoices.map((i) => i.reversalOfId).filter((id): id is string => Boolean(id)))
	);

	let matchingProducts = $derived.by(() => {
		const q = productQuery.trim().toLowerCase();
		return products
			.filter((p) => p.stockOnHand > 0)
			.filter((p) => !q || p.sku.toLowerCase().includes(q) || p.name.toLowerCase().includes(q))
			.slice(0, 8);
	});

	let totals = $derived.by(() => {
		let taxable = 0;
		let sgst = 0;
		let cgst = 0;
		let igst = 0;
		let total = 0;
		for (const item of cart) {
			const effectiveRate = taxMode === 'none' ? 0 : item.product.taxRateBps;
			const g = calculateGstBreakdown(
				item.product.unitPriceMinor * item.quantity,
				effectiveRate,
				taxMode === 'inter-state',
				taxSettings
			);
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
	}

	function addToCart(product: Product) {
		const existing = cart.find((c) => c.product.id === product.id);
		if (existing) {
			if (existing.quantity < product.stockOnHand) {
				cart = cart.map((c) =>
					c.product.id === product.id ? { ...c, quantity: c.quantity + 1 } : c
				);
			}
			return;
		}
		cart = [...cart, { product, quantity: 1 }];
		productQuery = '';
	}

	function updateQuantity(productId: string, rawQty: string, inputEl: HTMLInputElement) {
		const item = cart.find((c) => c.product.id === productId);
		if (!item) return;
		const qty = Number(rawQty);
		if (!Number.isSafeInteger(qty) || qty <= 0) {
			inputEl.value = String(item.quantity);
			return;
		}
		const clamped = Math.min(qty, item.product.stockOnHand);
		inputEl.value = String(clamped);
		cart = cart.map((c) => (c.product.id === productId ? { ...c, quantity: clamped } : c));
	}

	function removeFromCart(productId: string) {
		const removed = cart.find((c) => c.product.id === productId);
		cart = cart.filter((c) => c.product.id !== productId);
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
		if (submitting) return;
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
		taxMode = 'intra-state';
		successMessage = `Invoice saved (₹${formatMinorUnits(res.data.grandTotalMinor)}). Stock & ledger updated.`;
		await loadAll();
	}

	async function handleReverse(invoiceId: string) {
		if (reversingId) return;
		reversingId = invoiceId;
		errorMessage = '';
		successMessage = '';
		const res = await reverseInvoice(invoiceId);
		reversingId = null;
		if (!res.ok) {
			errorMessage = res.error.message;
			return;
		}
		successMessage = 'Invoice reversed — stock restored and credit entry posted.';
		await loadAll();
	}

	function handleKeys(event: KeyboardEvent) {
		const target = event.target as HTMLElement | null;
		if (target?.id === 'quick-agent-input' || target?.hasAttribute('data-global-search')) return;
		if (event.key === 'F2') {
			event.preventDefault();
			searchInput?.focus();
		} else if (event.key === 'F9') {
			event.preventDefault();
			void handleSaveInvoice();
		}
	}
</script>

<svelte:head>
	<title>Billing Counter · Desktop Billing</title>
</svelte:head>
<svelte:window onkeydown={handleKeys} />

<AppShell title="Billing Counter" subtitle="Keyboard-first invoicing (F2 search · F9 save)" currentPath="/billing">
	<div class="space-y-gutter-md">
		<!-- Stitch Counter Header with Keyboard Hints -->
		<div class="flex flex-wrap items-center justify-between gap-gutter-md">
			<div class="flex items-center gap-gutter-sm">
				<h1 class="font-heading text-headline-lg font-bold text-on-surface">Billing Counter</h1>
				<span class="tabular-mono rounded-sm bg-surface-container px-gutter-sm py-0.5 text-mono-sm text-on-surface-variant">
					{taxMode === 'intra-state' ? 'GST (SGST+CGST)' : taxMode === 'inter-state' ? 'IGST' : 'NON-GST'}
				</span>
			</div>
			<span class="hidden text-body-sm text-on-surface-variant md:inline">
				<kbd class="tabular-mono rounded-sm border border-outline-variant bg-surface-container px-1.5 py-0.5 text-mono-sm">F2</kbd>
				Add item
				<span class="mx-1.5">·</span>
				<kbd class="tabular-mono rounded-sm border border-outline-variant bg-surface-container px-1.5 py-0.5 text-mono-sm">F9</kbd>
				Save invoice
			</span>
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

		<div class="grid gap-gutter-lg lg:grid-cols-12">
			<!-- Left: Product Entry & Cart -->
			<section class="space-y-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg lg:col-span-8">
				<div class="grid gap-gutter-md sm:grid-cols-2">
					<div class="space-y-gutter-xs">
						<Label for="party-select">Customer</Label>
						<select
							id="party-select"
							bind:value={selectedPartyId}
							class="flex h-10 w-full rounded-sm border border-outline-variant bg-surface px-gutter-sm text-body-md"
						>
							<option value="">Select customer…</option>
							{#each parties as party (party.id)}
								<option value={party.id}>{party.name}</option>
							{/each}
						</select>
					</div>
					<div class="space-y-gutter-xs">
						<Label for="quick-party">Quick add customer</Label>
						<form
							class="flex gap-gutter-xs"
							onsubmit={(e) => {
								e.preventDefault();
								void quickAddCustomer();
							}}
						>
							<Input id="quick-party" class="rounded-sm" placeholder="Walk-in / Clinic name" bind:value={newCustomerName} />
							<Button type="submit" variant="outline" class="rounded-sm">
								<Plus /> Add
							</Button>
						</form>
					</div>
				</div>

				<div class="space-y-gutter-xs">
					<Label for="counter-search">Scan or search product (F2)</Label>
					<div class="relative">
						<Search class="pointer-events-none absolute top-1/2 left-gutter-sm size-4 -translate-y-1/2 text-on-surface-variant" />
						<Input
							bind:ref={searchInput}
							id="counter-search"
							type="search"
							placeholder="Type SKU or product name, press Enter to add…"
							class="rounded-sm pl-gutter-xl"
							bind:value={productQuery}
							onkeydown={(e) => {
								if (e.key === 'Enter' && matchingProducts.length > 0) {
									e.preventDefault();
									addToCart(matchingProducts[0]);
								}
							}}
						/>
					</div>
					{#if matchingProducts.length > 0}
						<div class="mt-gutter-xs flex flex-wrap gap-gutter-xs">
							{#each matchingProducts as p (p.id)}
								<Button type="button" size="sm" variant="outline" class="rounded-sm" onclick={() => addToCart(p)}>
									<span class="tabular-mono font-semibold">{p.sku}</span>
									<span>{p.name}</span>
									<span class="tabular-mono text-on-surface-variant">({p.stockOnHand})</span>
								</Button>
							{/each}
						</div>
					{/if}
				</div>

				<Table>
					<TableHeader class="bg-surface-container-low">
						<TableRow>
							<TableHead>Item</TableHead>
							<TableHead class="text-right">Qty</TableHead>
							<TableHead class="text-right">Rate</TableHead>
							<TableHead class="text-right">GST</TableHead>
							<TableHead class="text-right">Remove</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{#if cart.length === 0}
							<TableRow>
								<TableCell colspan={5} class="py-gutter-lg text-center text-body-sm text-on-surface-variant">
									Pick a product above or press F2 to start billing.
								</TableCell>
							</TableRow>
						{:else}
							{#each cart as item (item.product.id)}
								<TableRow>
									<TableCell>
										<span class="tabular-mono text-label-sm text-on-surface-variant">{item.product.sku}</span>
										<p class="font-medium">{item.product.name}</p>
									</TableCell>
									<TableCell class="text-right">
										<Input
											type="number"
											min={1}
											max={item.product.stockOnHand}
											aria-label={`Quantity for ${item.product.name}`}
											class="tabular-mono ml-auto w-20 rounded-sm text-right"
											value={String(item.quantity)}
											oninput={(e) => updateQuantity(item.product.id, e.currentTarget.value, e.currentTarget)}
										/>
									</TableCell>
									<TableCell class="tabular-mono text-right">₹{formatMinorUnits(item.product.unitPriceMinor)}</TableCell>
									<TableCell class="tabular-mono text-right">
										{taxMode === 'none' ? '0%' : formatTaxRate(item.product.taxRateBps)}
									</TableCell>
									<TableCell class="text-right">
										<Button
											type="button"
											size="icon-sm"
											variant="ghost"
											aria-label={`Remove ${item.product.name}`}
											onclick={() => removeFromCart(item.product.id)}
										>
											<Trash2 class="size-4" />
										</Button>
									</TableCell>
								</TableRow>
							{/each}
						{/if}
					</TableBody>
				</Table>
			</section>

			<!-- Right: Live GST Totals & Save -->
			<aside class="space-y-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg lg:col-span-4">
				<div class="flex items-center justify-between gap-gutter-sm">
					<h2 class="font-heading text-headline-md font-semibold">Invoice Summary</h2>
					{#if taxMode === 'none'}
						<Badge class="bg-warning-container text-on-warning-container">Non-GST Bill</Badge>
					{/if}
				</div>
				<div class="grid grid-cols-3 gap-gutter-xs" role="group" aria-label="Invoice tax mode">
					<Button
						type="button"
						size="sm"
						variant={taxMode === 'intra-state' ? 'default' : 'outline'}
						aria-pressed={taxMode === 'intra-state'}
						title="Intra-State (SGST + CGST)"
						class="rounded-sm px-gutter-xs text-label-sm"
						onclick={() => (taxMode = 'intra-state')}
					>
						GST
					</Button>
					<Button
						type="button"
						size="sm"
						variant={taxMode === 'inter-state' ? 'default' : 'outline'}
						aria-pressed={taxMode === 'inter-state'}
						class="rounded-sm px-gutter-xs text-label-sm"
						onclick={() => (taxMode = 'inter-state')}
					>
						IGST
					</Button>
					<Button
						type="button"
						size="sm"
						variant={taxMode === 'none' ? 'default' : 'outline'}
						aria-pressed={taxMode === 'none'}
						class="rounded-sm px-gutter-xs text-label-sm"
						onclick={() => (taxMode = 'none')}
					>
						No GST
					</Button>
				</div>

				<dl class="space-y-gutter-sm rounded-sm border border-outline-variant bg-surface-container-low p-gutter-md text-body-sm">
					<div class="flex justify-between">
						<dt class="text-on-surface-variant">{taxMode === 'none' ? 'Subtotal' : 'Taxable Subtotal'}</dt>
						<dd class="tabular-mono">₹{formatMinorUnits(totals.taxable)}</dd>
					</div>
					{#if taxMode === 'intra-state'}
						<div class="flex justify-between">
							<dt class="text-on-surface-variant">State GST (SGST)</dt>
							<dd class="tabular-mono">+₹{formatMinorUnits(totals.sgst)}</dd>
						</div>
						<div class="flex justify-between">
							<dt class="text-on-surface-variant">Central GST (CGST)</dt>
							<dd class="tabular-mono">+₹{formatMinorUnits(totals.cgst)}</dd>
						</div>
					{:else if taxMode === 'inter-state'}
						<div class="flex justify-between">
							<dt class="text-on-surface-variant">Integrated GST (IGST)</dt>
							<dd class="tabular-mono">+₹{formatMinorUnits(totals.igst)}</dd>
						</div>
					{:else}
						<div class="flex justify-between">
							<dt class="text-on-surface-variant">GST (Exempt / Non-GST)</dt>
							<dd class="tabular-mono">₹0.00</dd>
						</div>
					{/if}
					<div class="flex justify-between border-t border-outline-variant pt-gutter-sm font-bold text-on-surface">
						<dt>Grand Total</dt>
						<dd class="tabular-mono text-mono-md">₹{formatMinorUnits(totals.total)}</dd>
					</div>
				</dl>
			</aside>
		</div>

		<!-- Recent Invoices (with append-only Reversal) -->
		<section class="rounded-card border border-outline-variant bg-surface p-gutter-lg space-y-gutter-md">
			<h2 class="font-heading text-headline-md font-semibold">Recent Invoices</h2>
			<Table>
				<TableHeader class="bg-surface-container-low">
					<TableRow>
						<TableHead>Customer</TableHead>
						<TableHead>Status</TableHead>
						<TableHead class="text-right">Total</TableHead>
						<TableHead class="text-right">Action</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{#if invoices.length === 0}
						<TableRow>
							<TableCell colspan={4} class="py-gutter-md text-center text-body-sm text-on-surface-variant">
								No invoices posted yet.
							</TableCell>
						</TableRow>
					{:else}
						{#each invoices as inv (inv.id)}
							<TableRow>
								<TableCell class="font-medium">{inv.partyName}</TableCell>
								<TableCell>
									{#if reversedInvoiceIds.has(inv.id)}
										<Badge class="bg-warning-container text-on-warning-container">reversed</Badge>
									{:else}
										<Badge class={inv.status === 'posted' ? 'bg-success-container text-on-success-container' : 'bg-error-container text-on-error-container'}>
											{inv.status}
										</Badge>
									{/if}
								</TableCell>
								<TableCell class="tabular-mono text-right font-semibold">₹{formatMinorUnits(inv.grandTotalMinor)}</TableCell>
								<TableCell class="text-right">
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
								</TableCell>
							</TableRow>
						{/each}
					{/if}
				</TableBody>
			</Table>
		</section>
	</div>

	{#snippet footer()}
		<div class="flex flex-wrap items-center justify-between gap-gutter-md" aria-label="Live invoice totals">
			<div class="flex flex-wrap items-center gap-gutter-lg">
				<div>
					<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">Subtotal</span>
					<span class="tabular-mono text-mono-md text-on-surface">₹{formatMinorUnits(totals.taxable)}</span>
				</div>
				<div>
					<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">
						{taxMode === 'intra-state' ? 'SGST + CGST' : taxMode === 'inter-state' ? 'IGST' : 'Tax'}
					</span>
					<span class="tabular-mono text-mono-md text-on-surface">
						₹{formatMinorUnits(totals.sgst + totals.cgst + totals.igst)}
					</span>
				</div>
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

	<!-- Stitch Reversible Undo Toast (centered above sticky footer so it never collides with bottom-right Agent FAB) -->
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
