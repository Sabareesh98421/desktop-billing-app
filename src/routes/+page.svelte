<script lang="ts">
	import { onMount } from 'svelte';
	import FileUp from '@lucide/svelte/icons/file-up';
	import PackagePlus from '@lucide/svelte/icons/package-plus';
	import Search from '@lucide/svelte/icons/search';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import Plus from '@lucide/svelte/icons/plus';
	import Minus from '@lucide/svelte/icons/minus';
	import PackageOpen from '@lucide/svelte/icons/package-open';
	import AppShell from '$lib/components/app-shell.svelte';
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
	import { Skeleton } from '$lib/components/ui/skeleton';
	import {
		Table,
		TableBody,
		TableCell,
		TableHead,
		TableHeader,
		TableRow
	} from '$lib/components/ui/table';
	import type { Product } from '$lib/domain';
	import {
		adjustStock,
		createProduct,
		filterProducts,
		formatMinorUnits,
		formatTaxRate,
		getStockStatus,
		listProducts,
		parseProductDraft,
		parseStockAdjustmentDraft,
		type FormErrors,
		type ProductDraft,
		type ProductField,
		type StockAdjustmentDraft,
		type StockAdjustmentField,
		type StockStatus
	} from '$lib/features/inventory';

	let products = $state<Product[]>([]);
	let loading = $state(true);
	let loadError = $state('');
	let searchQuery = $state('');
	let attentionOnly = $state(false);
	let searchInput = $state<HTMLInputElement | null>(null);
	let announcement = $state('');

	let addOpen = $state(false);
	let addPending = $state(false);
	let addDraft = $state<ProductDraft>(emptyProductDraft());
	let addErrors = $state<FormErrors<ProductField>>({});
	let addServerError = $state('');

	let adjustOpen = $state(false);
	let adjustPending = $state(false);
	let selectedProduct = $state<Product | null>(null);
	let adjustDraft = $state<StockAdjustmentDraft>({ direction: 'in', quantity: '', reason: '' });
	let adjustErrors = $state<FormErrors<StockAdjustmentField>>({});
	let adjustServerError = $state('');

	let visibleProducts = $derived(filterProducts(products, searchQuery, attentionOnly));
	let attentionCount = $derived(
		products.filter((product) => getStockStatus(product) !== 'OK').length
	);

	onMount(() => {
		void loadProducts();
	});

	function emptyProductDraft(): ProductDraft {
		return { sku: '', name: '', unit: '', unitPrice: '', taxRate: '0', reorderLevel: '0' };
	}

	async function loadProducts() {
		loading = true;
		loadError = '';
		const result = await listProducts();
		loading = false;
		if (!result.ok) {
			loadError = 'The local inventory service is unavailable. Reopen the desktop app and try again.';
			return;
		}
		products = result.data;
	}

	function openAddDialog() {
		addDraft = emptyProductDraft();
		addErrors = {};
		addServerError = '';
		addOpen = true;
	}

	async function submitProduct(event: SubmitEvent) {
		event.preventDefault();
		if (addPending) return;
		const parsed = parseProductDraft(addDraft);
		if (!parsed.ok) {
			addErrors = parsed.errors;
			addServerError = '';
			return;
		}

		addPending = true;
		addErrors = {};
		addServerError = '';
		const result = await createProduct(parsed.value);
		addPending = false;
		if (!result.ok) {
			addServerError = result.error.message;
			return;
		}

		products = [...products, result.data].sort((a, b) => a.name.localeCompare(b.name));
		loadError = '';
		addOpen = false;
		announcement = `${result.data.name} added with zero stock.`;
	}

	function openAdjustDialog(product: Product) {
		selectedProduct = product;
		adjustDraft = { direction: 'in', quantity: '', reason: '' };
		adjustErrors = {};
		adjustServerError = '';
		adjustOpen = true;
	}

	async function submitAdjustment(event: SubmitEvent) {
		event.preventDefault();
		if (adjustPending || !selectedProduct) return;
		const productId = selectedProduct.id;
		const parsed = parseStockAdjustmentDraft(productId, adjustDraft);
		if (!parsed.ok) {
			adjustErrors = parsed.errors;
			adjustServerError = '';
			return;
		}

		adjustPending = true;
		adjustErrors = {};
		adjustServerError = '';
		const result = await adjustStock(parsed.value);
		adjustPending = false;
		if (!result.ok) {
			adjustServerError = result.error.message;
			return;
		}

		products = products.map((product) => (product.id === productId ? result.data : product));
		adjustOpen = false;
		announcement = `${result.data.name} stock updated to ${result.data.stockOnHand} ${result.data.unit}.`;
	}

	function clearFilters() {
		searchQuery = '';
		attentionOnly = false;
	}

	function handleSearchShortcut(event: KeyboardEvent) {
		if (addOpen || adjustOpen || event.ctrlKey || event.metaKey || event.altKey) return;
		const target = event.target;
		if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
		if (event.key !== '/') return;
		event.preventDefault();
		searchInput?.focus();
	}

	function getAddOpen() {
		return addOpen;
	}

	function setAddOpen(open: boolean) {
		if (!addPending) addOpen = open;
	}

	function getAdjustOpen() {
		return adjustOpen;
	}

	function setAdjustOpen(open: boolean) {
		if (!adjustPending) adjustOpen = open;
	}

	function statusClass(status: StockStatus): string {
		if (status === 'OK') return 'bg-success-container text-on-success-container';
		if (status === 'Low') return 'bg-secondary-container text-on-secondary-container';
		return 'bg-error-container text-on-error-container';
	}
</script>

<svelte:head>
	<title>Inventory · Desktop Billing</title>
	<meta name="description" content="Manage products and stock in the local billing workspace." />
</svelte:head>
<svelte:window onkeydown={handleSearchShortcut} />

<AppShell>
	<div class="space-y-gutter-lg">
		<section class="flex flex-col gap-gutter-md sm:flex-row sm:items-end sm:justify-between">
			<div>
				<p class="text-label-sm font-semibold tracking-wide text-primary uppercase">Catalog</p>
				<h1 class="mt-gutter-xs font-heading text-headline-lg font-bold text-on-surface">Inventory</h1>
				<p class="mt-gutter-xs text-body-sm text-on-surface-variant">
					Track product prices, reorder thresholds, and stock on hand.
				</p>
			</div>
			<div class="flex flex-wrap gap-gutter-sm">
				<Button href="/inventory/import" variant="outline" class="rounded-sm">
					<FileUp />
					Import File
				</Button>
				<Button class="rounded-sm" onclick={openAddDialog}>
					<PackagePlus />
					Add Product
				</Button>
			</div>
		</section>

		<section
			class="rounded-card border border-outline-variant bg-surface"
			aria-label="Inventory catalog"
			aria-busy={loading}
		>
			<div class="border-b border-outline-variant p-gutter-md">
				<div class="flex flex-col gap-gutter-md lg:flex-row lg:items-center lg:justify-between">
					<div class="relative min-w-0 flex-1 lg:max-w-md">
						<Label for="product-search" class="sr-only">Search by SKU or product name</Label>
						<Search
							class="pointer-events-none absolute top-1/2 left-gutter-sm size-4 -translate-y-1/2 text-on-surface-variant"
							aria-hidden="true"
						/>
						<Input
							bind:ref={searchInput}
							id="product-search"
							type="search"
							placeholder="Search SKU or product name"
							class="rounded-sm pr-gutter-xl pl-gutter-xl"
							bind:value={searchQuery}
						/>
						<kbd
							class="tabular-mono pointer-events-none absolute top-1/2 right-gutter-sm -translate-y-1/2 rounded-sm border border-outline-variant px-gutter-xs text-label-sm text-on-surface-variant"
							aria-hidden="true">/</kbd
						>
					</div>
					<div class="flex flex-wrap items-center gap-gutter-sm">
						<Button
							variant={attentionOnly ? 'default' : 'outline'}
							size="sm"
							class="rounded-sm"
							aria-pressed={attentionOnly}
							onclick={() => (attentionOnly = !attentionOnly)}
						>
							<TriangleAlert />
							Needs attention
							{#if attentionCount > 0}
								<span class="tabular-mono">{attentionCount}</span>
							{/if}
						</Button>
						<span class="text-label-sm text-on-surface-variant" aria-live="polite">
							{visibleProducts.length} of {products.length} shown
						</span>
					</div>
				</div>
			</div>

			{#if loading}
				<div class="space-y-gutter-md p-gutter-md" aria-hidden="true">
					<div class="grid grid-cols-4 gap-gutter-md">
						<Skeleton class="h-8" />
						<Skeleton class="h-8" />
						<Skeleton class="h-8" />
						<Skeleton class="h-8" />
					</div>
					{#each Array(5) as _, index (index)}
						<Skeleton class="h-10 w-full" />
					{/each}
				</div>
				<p class="sr-only" role="status">Loading inventory</p>
			{:else if loadError}
				<div class="p-gutter-lg" role="alert">
					<div class="rounded-card border border-error bg-error-container p-gutter-md text-on-error-container">
						<p class="font-semibold">Inventory could not be loaded</p>
						<p class="mt-gutter-xs text-body-sm">{loadError}</p>
						<Button variant="outline" size="sm" class="mt-gutter-md rounded-sm" onclick={loadProducts}>
							Retry
						</Button>
					</div>
				</div>
			{:else if products.length === 0}
				<div class="flex flex-col items-center px-gutter-lg py-gutter-xl text-center">
					<PackageOpen class="size-8 text-on-surface-variant" aria-hidden="true" />
					<h2 class="mt-gutter-md font-heading text-headline-md font-semibold">No products yet</h2>
					<p class="mt-gutter-xs text-body-sm text-on-surface-variant">
						Add your first product to start tracking stock.
					</p>
					<Button class="mt-gutter-md rounded-sm" onclick={openAddDialog}>
						<PackagePlus />
						Add Product
					</Button>
				</div>
			{:else if visibleProducts.length === 0}
				<div class="px-gutter-lg py-gutter-xl text-center">
					<h2 class="font-heading text-headline-md font-semibold">No matching products</h2>
					<p class="mt-gutter-xs text-body-sm text-on-surface-variant">
						No products match your search or filter.
					</p>
					<Button variant="outline" size="sm" class="mt-gutter-md rounded-sm" onclick={clearFilters}>
						Clear filters
					</Button>
				</div>
			{:else}
				<div class="hidden md:block">
					<Table aria-label="Products and current stock">
						<TableHeader class="bg-surface-container-low">
							<TableRow class="hover:bg-surface-container-low">
								<TableHead class="tabular-mono px-gutter-md text-label-sm">SKU</TableHead>
								<TableHead class="text-label-sm">Product name</TableHead>
								<TableHead class="text-label-sm">Unit</TableHead>
								<TableHead class="text-right text-label-sm">Unit price</TableHead>
								<TableHead class="text-right text-label-sm">Tax rate</TableHead>
								<TableHead class="text-right text-label-sm">Reorder level</TableHead>
								<TableHead class="text-right text-label-sm">Stock on hand</TableHead>
								<TableHead class="text-label-sm">Status</TableHead>
								<TableHead class="pr-gutter-md text-right text-label-sm">Action</TableHead>
							</TableRow>
						</TableHeader>
						<TableBody>
							{#each visibleProducts as product (product.id)}
								{@const status = getStockStatus(product)}
								<TableRow>
									<TableCell class="tabular-mono px-gutter-md text-mono-sm font-semibold">{product.sku}</TableCell>
									<TableCell class="max-w-64 whitespace-normal font-medium">{product.name}</TableCell>
									<TableCell>{product.unit}</TableCell>
									<TableCell class="tabular-mono text-right text-mono-sm">{formatMinorUnits(product.unitPriceMinor)}</TableCell>
									<TableCell class="tabular-mono text-right text-mono-sm">{formatTaxRate(product.taxRateBps)}</TableCell>
									<TableCell class="tabular-mono text-right text-mono-sm">{product.reorderLevel}</TableCell>
									<TableCell class="tabular-mono text-right text-mono-md font-semibold">{product.stockOnHand}</TableCell>
									<TableCell><Badge class={statusClass(status)}>{status}</Badge></TableCell>
									<TableCell class="pr-gutter-md text-right">
										<Button variant="outline" size="sm" class="rounded-sm" onclick={() => openAdjustDialog(product)}>
											Adjust stock
										</Button>
									</TableCell>
								</TableRow>
							{/each}
						</TableBody>
					</Table>
				</div>

				<div class="divide-y divide-outline-variant md:hidden">
					{#each visibleProducts as product (product.id)}
						{@const status = getStockStatus(product)}
						<article class="space-y-gutter-md p-gutter-md" aria-label={product.name}>
							<div class="flex items-start justify-between gap-gutter-sm">
								<div class="min-w-0">
									<p class="tabular-mono text-mono-sm font-semibold text-primary">{product.sku}</p>
									<h2 class="mt-gutter-xs font-heading text-title-md font-semibold">{product.name}</h2>
								</div>
								<Badge class={statusClass(status)}>{status}</Badge>
							</div>
							<dl class="grid grid-cols-3 gap-gutter-md text-body-sm">
								<div>
									<dt class="text-label-sm text-on-surface-variant">Stock</dt>
									<dd class="tabular-mono mt-gutter-xs font-semibold">{product.stockOnHand} {product.unit}</dd>
								</div>
								<div>
									<dt class="text-label-sm text-on-surface-variant">Unit price</dt>
									<dd class="tabular-mono mt-gutter-xs">{formatMinorUnits(product.unitPriceMinor)}</dd>
								</div>
								<div>
									<dt class="text-label-sm text-on-surface-variant">Tax</dt>
									<dd class="tabular-mono mt-gutter-xs">{formatTaxRate(product.taxRateBps)}</dd>
								</div>
							</dl>
							<div class="flex items-center justify-between gap-gutter-sm">
								<span class="text-label-sm text-on-surface-variant">Reorder at {product.reorderLevel}</span>
								<Button variant="outline" size="sm" class="rounded-sm" onclick={() => openAdjustDialog(product)}>
									Adjust stock
								</Button>
							</div>
						</article>
					{/each}
				</div>
			{/if}
		</section>
	</div>
</AppShell>

<p class="sr-only" role="status" aria-live="polite">{announcement}</p>

<Dialog bind:open={getAddOpen, setAddOpen}>
	<DialogContent
		class="max-h-[calc(100dvh-var(--layout-topbar-height))] gap-gutter-lg overflow-y-auto rounded-card sm:max-w-xl"
		showCloseButton={!addPending}
	>
		<DialogHeader>
			<DialogTitle class="font-heading text-headline-md">Add Product</DialogTitle>
			<DialogDescription class="text-body-sm text-on-surface-variant">
				Create a catalog item. Stock starts at zero; use Adjust stock to record a receipt.
			</DialogDescription>
		</DialogHeader>
		<form class="space-y-gutter-md" onsubmit={submitProduct} novalidate>
			{#if addServerError}
				<div class="rounded-sm border border-error bg-error-container p-gutter-sm text-body-sm text-on-error-container" role="alert">
					{addServerError}
				</div>
			{/if}
			<div class="space-y-gutter-xs">
				<Label for="product-name">Product name</Label>
				<Input id="product-name" class="rounded-sm" bind:value={addDraft.name} maxlength={200} aria-invalid={!!addErrors.name} aria-describedby={addErrors.name ? 'product-name-error' : undefined} />
				{#if addErrors.name}<p id="product-name-error" class="text-label-sm text-error">{addErrors.name}</p>{/if}
			</div>
			<div class="grid gap-gutter-md sm:grid-cols-2">
				<div class="space-y-gutter-xs">
					<Label for="product-sku">SKU</Label>
					<Input id="product-sku" class="tabular-mono rounded-sm" bind:value={addDraft.sku} maxlength={64} aria-invalid={!!addErrors.sku} aria-describedby={addErrors.sku ? 'product-sku-error' : undefined} />
					{#if addErrors.sku}<p id="product-sku-error" class="text-label-sm text-error">{addErrors.sku}</p>{/if}
				</div>
				<div class="space-y-gutter-xs">
					<Label for="product-unit">Unit</Label>
					<Input id="product-unit" class="rounded-sm" placeholder="box, pack, each" bind:value={addDraft.unit} maxlength={32} aria-invalid={!!addErrors.unit} aria-describedby={addErrors.unit ? 'product-unit-error' : undefined} />
					{#if addErrors.unit}<p id="product-unit-error" class="text-label-sm text-error">{addErrors.unit}</p>{/if}
				</div>
				<div class="space-y-gutter-xs">
					<Label for="product-price">Unit price</Label>
					<Input id="product-price" class="tabular-mono rounded-sm" inputmode="decimal" placeholder="0.00" bind:value={addDraft.unitPrice} aria-invalid={!!addErrors.unitPrice} aria-describedby={addErrors.unitPrice ? 'product-price-error' : undefined} />
					{#if addErrors.unitPrice}<p id="product-price-error" class="text-label-sm text-error">{addErrors.unitPrice}</p>{/if}
				</div>
				<div class="space-y-gutter-xs">
					<Label for="product-tax">GST Slab / Tax rate (%)</Label>
					<Input id="product-tax" class="tabular-mono rounded-sm" inputmode="decimal" bind:value={addDraft.taxRate} aria-invalid={!!addErrors.taxRate} aria-describedby={addErrors.taxRate ? 'product-tax-error' : undefined} />
					<div class="flex flex-wrap gap-gutter-xs pt-gutter-xs">
						{#each ['0', '5', '12', '18', '28'] as slab (slab)}
							<Button type="button" size="sm" variant={addDraft.taxRate === slab ? 'default' : 'outline'} class="h-7 rounded-sm px-gutter-sm text-label-sm" onclick={() => (addDraft.taxRate = slab)}>
								{slab}%
							</Button>
						{/each}
					</div>
					{#if addErrors.taxRate}<p id="product-tax-error" class="text-label-sm text-error">{addErrors.taxRate}</p>{/if}
				</div>
			</div>
			<div class="space-y-gutter-xs">
				<Label for="product-reorder">Re-stock alert level</Label>
				<Input id="product-reorder" class="tabular-mono rounded-sm" inputmode="numeric" bind:value={addDraft.reorderLevel} aria-invalid={!!addErrors.reorderLevel} aria-describedby={addErrors.reorderLevel ? 'product-reorder-error' : 'product-reorder-hint'} />
				{#if addErrors.reorderLevel}
					<p id="product-reorder-error" class="text-label-sm text-error">{addErrors.reorderLevel}</p>
				{:else}
					<p id="product-reorder-hint" class="text-label-sm text-on-surface-variant">
						Minimum stock before a Low Stock alert triggers. Example: enter 5 to get alerted when 5 or fewer units remain (enter 0 to turn off).
					</p>
				{/if}
			</div>
			<div class="flex flex-col-reverse gap-gutter-sm border-t border-outline-variant pt-gutter-md sm:flex-row sm:justify-end">
				<Button type="button" variant="outline" class="rounded-sm" disabled={addPending} onclick={() => (addOpen = false)}>Cancel</Button>
				<Button type="submit" class="rounded-sm" disabled={addPending}>{addPending ? 'Saving…' : 'Save Product'}</Button>
			</div>
		</form>
	</DialogContent>
</Dialog>

<Dialog bind:open={getAdjustOpen, setAdjustOpen}>
	<DialogContent class="gap-gutter-lg rounded-card sm:max-w-md" showCloseButton={!adjustPending}>
		<DialogHeader>
			<DialogTitle class="font-heading text-headline-md">Adjust Stock</DialogTitle>
			<DialogDescription class="text-body-sm text-on-surface-variant">
				{#if selectedProduct}
					{selectedProduct.name} · Current stock:
					<span class="tabular-mono font-semibold">{selectedProduct.stockOnHand} {selectedProduct.unit}</span>
				{/if}
			</DialogDescription>
		</DialogHeader>
		<form class="space-y-gutter-md" onsubmit={submitAdjustment} novalidate>
			{#if adjustServerError}
				<div class="rounded-sm border border-error bg-error-container p-gutter-sm text-body-sm text-on-error-container" role="alert">
					{adjustServerError}
				</div>
			{/if}
			<fieldset>
				<legend class="text-sm font-medium">Movement type</legend>
				<div class="mt-gutter-xs grid grid-cols-2 gap-gutter-sm">
					<Button type="button" variant={adjustDraft.direction === 'in' ? 'default' : 'outline'} class="rounded-sm" aria-pressed={adjustDraft.direction === 'in'} onclick={() => (adjustDraft.direction = 'in')}>
						<Plus /> Receipt
					</Button>
					<Button type="button" variant={adjustDraft.direction === 'out' ? 'default' : 'outline'} class="rounded-sm" aria-pressed={adjustDraft.direction === 'out'} onclick={() => (adjustDraft.direction = 'out')}>
						<Minus /> Issue
					</Button>
				</div>
			</fieldset>
			<div class="space-y-gutter-xs">
				<Label for="adjust-quantity">Quantity</Label>
				<Input id="adjust-quantity" class="tabular-mono rounded-sm" inputmode="numeric" placeholder="0" bind:value={adjustDraft.quantity} aria-invalid={!!adjustErrors.quantity} aria-describedby={adjustErrors.quantity ? 'adjust-quantity-error' : undefined} />
				{#if adjustErrors.quantity}<p id="adjust-quantity-error" class="text-label-sm text-error">{adjustErrors.quantity}</p>{/if}
			</div>
			<div class="space-y-gutter-xs">
				<Label for="adjust-reason">Reason</Label>
				<Input id="adjust-reason" class="rounded-sm" placeholder={adjustDraft.direction === 'in' ? 'Opening stock, purchase…' : 'Sale, damage…'} bind:value={adjustDraft.reason} maxlength={500} aria-invalid={!!adjustErrors.reason} aria-describedby={adjustErrors.reason ? 'adjust-reason-error' : undefined} />
				{#if adjustErrors.reason}<p id="adjust-reason-error" class="text-label-sm text-error">{adjustErrors.reason}</p>{/if}
			</div>
			<div class="flex flex-col-reverse gap-gutter-sm border-t border-outline-variant pt-gutter-md sm:flex-row sm:justify-end">
				<Button type="button" variant="outline" class="rounded-sm" disabled={adjustPending} onclick={() => (adjustOpen = false)}>Cancel</Button>
				<Button type="submit" class="rounded-sm" disabled={adjustPending}>{adjustPending ? 'Adjusting…' : 'Apply Adjustment'}</Button>
			</div>
		</form>
	</DialogContent>
</Dialog>
