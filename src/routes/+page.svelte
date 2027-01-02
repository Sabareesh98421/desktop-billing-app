<script lang="ts">
	import { page } from '$app/stores';
	import { onMount } from 'svelte';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import FileUp from '@lucide/svelte/icons/file-up';
	import Filter from '@lucide/svelte/icons/filter';
	import Minus from '@lucide/svelte/icons/minus';
	import PackageOpen from '@lucide/svelte/icons/package-open';
	import PackagePlus from '@lucide/svelte/icons/package-plus';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Plus from '@lucide/svelte/icons/plus';
	import Search from '@lucide/svelte/icons/search';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import type { Product, StockMovement } from '$lib/domain';
	import { tr } from '$lib/i18n/state.svelte';
	import { loadPageState, savePageStateDebounced } from '$lib/state/persist';
	import {
		AddProductDialog,
		AdjustStockDialog,
		adjustStock,
		createProduct,
		formatMinorUnits,
		formatPriceMargin,
		formatTaxRate,
		getStockStatus,
		isValidProductUnit,
		listProducts,
		listStockMovements,
		normalizeProductUnit,
		parseProductDraft,
		parseStockAdjustmentDraft,
		updateProduct,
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
	let statusFilter = $state<'All' | 'Low' | 'Out'>('All');
	let filterPanelOpen = $state(true);
	let stateHydrated = $state(false);
	let searchInput = $state<HTMLInputElement | null>(null);
	let announcement = $state('');

	let activeProductId = $state<string | null>(null);
	let expandedRowId = $state<string | null>(null);
	let movements = $state<StockMovement[]>([]);
	let movementsLoading = $state(false);
	let movementPage = $state(0);
	const MOVEMENT_PAGE_SIZE = 5;

	let movementSeq = 0;

	let addOpen = $state(false);
	let addMode = $state<'add' | 'edit'>('add');
	let editingProductId = $state<string | null>(null);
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

	let visibleProducts = $derived.by(() => {
		const q = searchQuery.trim().toLowerCase();
		return products.filter((p) => {
			if (statusFilter !== 'All' && getStockStatus(p) !== statusFilter) return false;
			if (!q) return true;
			return p.sku.toLowerCase().includes(q) || p.name.toLowerCase().includes(q);
		});
	});

	let activeProduct = $derived(
		visibleProducts.find((p) => p.id === activeProductId) ?? visibleProducts[0] ?? null
	);

	let lowCount = $derived(products.filter((p) => getStockStatus(p) === 'Low').length);
	let outCount = $derived(products.filter((p) => getStockStatus(p) === 'Out').length);

	let pagedMovements = $derived(
		movements.slice(movementPage * MOVEMENT_PAGE_SIZE, (movementPage + 1) * MOVEMENT_PAGE_SIZE)
	);
	let totalMovementPages = $derived(Math.max(1, Math.ceil(movements.length / MOVEMENT_PAGE_SIZE)));

	$effect(() => {
		const id = activeProduct?.id;
		if (!id) {
			movements = [];
			movementPage = 0;
			return;
		}
		const timer = setTimeout(() => {
			void fetchMovements(id);
		}, 250);
		return () => clearTimeout(timer);
	});

	async function fetchMovements(productId: string) {
		const seq = ++movementSeq;
		movementsLoading = true;
		movementPage = 0;
		const res = await listStockMovements(productId);
		if (seq !== movementSeq) return;
		movementsLoading = false;
		movements = res.ok ? res.data : [];
	}

	function formatMoveDate(iso: string): string {
		const d = new Date(iso);
		if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
		return new Intl.DateTimeFormat('en-IN', {
			day: '2-digit',
			month: 'short',
			year: 'numeric'
		}).format(d);
	}

	$effect(() => {
		if (!stateHydrated) return;
		savePageStateDebounced('inventory', {
			searchQuery,
			statusFilter,
			filterPanelOpen,
			activeProductId,
			expandedRowId
		});
	});

	$effect(() => {
		const urlQuery = $page.url.searchParams.get('q');
		if (urlQuery !== null && urlQuery.trim()) {
			searchQuery = urlQuery.trim();
			statusFilter = 'All';
		}
	});

	onMount(() => {
		const saved = loadPageState<{
			searchQuery: string;
			statusFilter: 'All' | 'Low' | 'Out';
			filterPanelOpen: boolean;
			activeProductId: string | null;
			expandedRowId: string | null;
		}>('inventory', {
			searchQuery: '',
			statusFilter: 'All',
			filterPanelOpen: true,
			activeProductId: null,
			expandedRowId: null
		});
		const initialUrlQuery =
			typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('q') : null;
		searchQuery = initialUrlQuery?.trim() || saved.searchQuery;
		statusFilter = initialUrlQuery?.trim()
			? 'All'
			: saved.statusFilter === 'Low' || saved.statusFilter === 'Out'
				? saved.statusFilter
				: 'All';
		filterPanelOpen = saved.filterPanelOpen;
		activeProductId = saved.activeProductId;
		expandedRowId = saved.expandedRowId;
		stateHydrated = true;
		void loadProducts();
	});

	function emptyProductDraft(): ProductDraft {
		return {
			sku: '',
			name: '',
			unit: 'pcs',
			costPrice: '0.00',
			unitPrice: '',
			taxRate: '0',
			reorderLevel: '0'
		};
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
		if (result.data.length > 0 && !activeProductId) activeProductId = result.data[0].id;
	}

	function openAddDialog() {
		addMode = 'add';
		editingProductId = null;
		addDraft = emptyProductDraft();
		addErrors = {};
		addServerError = '';
		addOpen = true;
	}

	function openEditDialog(product: Product) {
		addMode = 'edit';
		editingProductId = product.id;
		const safeUnit = isValidProductUnit(product.unit) ? normalizeProductUnit(product.unit) : 'pcs';
		addDraft = {
			sku: product.sku,
			name: product.name,
			unit: safeUnit,
			costPrice: formatMinorUnits(product.costPriceMinor ?? 0).replace(/,/g, ''),
			unitPrice: (product.unitPriceMinor / 100).toFixed(2),
			taxRate: String(product.taxRateBps / 100),
			reorderLevel: String(product.reorderLevel)
		};
		addErrors = {};
		addServerError = !isValidProductUnit(product.unit)
			? `Legacy unit "${product.unit}" was reset to "pcs" — pick the right Electrical or Plumbing unit and click Save Changes.`
			: '';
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
		if (addMode === 'edit' && editingProductId) {
			const result = await updateProduct({ id: editingProductId, ...parsed.value });
			addPending = false;
			if (!result.ok) {
				addServerError = result.error.message;
				return;
			}
			products = products
				.map((p) => (p.id === result.data.id ? result.data : p))
				.sort((a, b) => a.name.localeCompare(b.name));
			activeProductId = result.data.id;
			addOpen = false;
			announcement = `${result.data.name} updated (${result.data.unit}).`;
			return;
		}

		const result = await createProduct(parsed.value);
		addPending = false;
		if (!result.ok) {
			addServerError = result.error.message;
			return;
		}

		products = [...products, result.data].sort((a, b) => a.name.localeCompare(b.name));
		activeProductId = result.data.id;
		loadError = '';
		addOpen = false;
		announcement = `${result.data.name} added with zero stock.`;
	}

	function openAdjustDialog(product: Product, direction: 'in' | 'out' = 'in') {
		selectedProduct = product;
		adjustDraft = { direction, quantity: '', reason: '' };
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
		activeProductId = result.data.id;
		adjustOpen = false;
		announcement = `${result.data.name} stock updated to ${result.data.stockOnHand} ${result.data.unit}.`;
		void fetchMovements(productId);
	}

	function clearFilters() {
		searchQuery = '';
		statusFilter = 'All';
	}

	function selectRow(id: string) {
		activeProductId = id;
		expandedRowId = expandedRowId === id ? null : id;
	}

	function handleSearchShortcut(event: KeyboardEvent) {
		if (addOpen || adjustOpen || event.ctrlKey || event.metaKey || event.altKey) return;
		const target = event.target;
		if (
			target instanceof HTMLInputElement ||
			target instanceof HTMLTextAreaElement ||
			target instanceof HTMLSelectElement ||
			(target instanceof HTMLElement && target.isContentEditable)
		) {
			return;
		}
		if (event.key !== '/') return;
		event.preventDefault();
		searchInput?.focus();
	}

	function statusClass(status: StockStatus): string {
		if (status === 'OK') return 'bg-success-container text-on-success-container';
		if (status === 'Low') return 'bg-warning-container text-on-warning-container';
		return 'bg-error-container text-on-error-container';
	}
</script>

<svelte:head>
	<title>{tr('inventory.title')} · Desktop Billing</title>
	<meta name="description" content="Manage products and stock in the local billing workspace." />
</svelte:head>
<svelte:window onkeydown={handleSearchShortcut} />

	<div class="flex flex-col gap-gutter-md">
		<!-- Stitch Page Header -->
		<div class="flex flex-wrap items-center justify-between gap-gutter-md">
			<div>
				<h1 class="font-heading text-headline-lg font-bold text-on-surface">{tr('inventory.title')}</h1>
				<p class="text-body-sm text-on-surface-variant">
					{products.length} SKUs · {lowCount} {tr('common.low')} · {outCount} {tr('common.out')}
				</p>
			</div>
			<div class="flex items-center gap-gutter-sm">
				<Button href="/inventory/import" variant="outline" size="sm" class="rounded-sm bg-surface">
					<FileUp class="size-4" />
					{tr('inventory.importFile')}
				</Button>
				<Button size="sm" class="rounded-sm" onclick={openAddDialog}>
					<PackagePlus class="size-4" />
					{tr('inventory.addProduct')}
				</Button>
			</div>
		</div>

		{#if loadError}
			<div class="rounded-card border border-error bg-error-container p-gutter-md text-on-error-container" role="alert">
				<p class="font-semibold">Inventory could not be loaded</p>
				<p class="mt-gutter-xs text-body-sm">{loadError}</p>
				<Button variant="outline" size="sm" class="mt-gutter-sm rounded-sm bg-surface" onclick={loadProducts}>
					Retry
				</Button>
			</div>
		{/if}

		<!-- Stitch Master-Detail Grid (Left 5/12 List, Right 7/12 Detail Panel) -->
		<div class="grid grid-cols-1 items-start gap-gutter-md lg:grid-cols-12">
			<!-- Left: Product List -->
			<section
				class="overflow-hidden rounded-card border border-outline-variant bg-surface lg:col-span-5"
				aria-label="Inventory catalog"
				aria-busy={loading}
			>
				<div class="flex items-center gap-gutter-sm border-b border-outline-variant p-gutter-sm">
					<div class="relative flex-1">
						<Label for="product-search" class="sr-only">Filter by name or SKU</Label>
						<Search
							class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-on-surface-variant"
							aria-hidden="true"
						/>
						<input
							bind:this={searchInput}
							id="product-search"
							type="search"
							autocomplete="off"
							placeholder={tr('inventory.filterPlaceholder')}
							class="h-8 w-full min-w-0 rounded-sm border border-outline-variant bg-surface-container-low pr-2 pl-8 text-body-sm text-on-surface outline-none transition-colors placeholder:text-muted-foreground focus:border-primary focus:bg-surface focus:ring-1 focus:ring-primary"
							value={searchQuery}
							oninput={(e) => {
								searchQuery = e.currentTarget.value;
							}}
						/>
					</div>
					<button
						type="button"
						aria-expanded={filterPanelOpen}
						onclick={() => (filterPanelOpen = !filterPanelOpen)}
						class="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-sm border border-outline-variant bg-surface px-gutter-sm text-label-lg font-semibold text-on-surface hover:bg-surface-container-low"
					>
						<Filter class="size-3.5" aria-hidden="true" />
						<span>{tr('inventory.filters')}</span>
						{#if statusFilter !== 'All'}
							<span class="tabular-mono rounded-sm bg-primary-tint px-1.5 text-mono-sm text-on-primary-tint">1</span>
						{/if}
					</button>
				</div>

				{#if filterPanelOpen}
					<div class="flex flex-wrap items-center gap-gutter-sm border-b border-outline-variant bg-surface-container-low p-gutter-sm">
						<span class="text-label-sm font-semibold text-on-surface-variant uppercase">{tr('common.status')}:</span>
						{#each [
							{ id: 'All', label: tr('common.all') },
							{ id: 'Low', label: tr('common.low') },
							{ id: 'Out', label: tr('common.out') }
						] as tab (tab.id)}
							<button
								type="button"
								aria-pressed={statusFilter === tab.id}
								onclick={() => (statusFilter = tab.id as 'All' | 'Low' | 'Out')}
								class="cursor-pointer rounded-sm border px-2 py-0.5 text-label-sm font-semibold transition-colors {statusFilter ===
								tab.id
									? 'border-primary/20 bg-primary-tint text-on-primary-tint'
									: 'border-outline-variant bg-surface text-on-surface-variant hover:text-on-surface'}"
							>
								{tab.label}
							</button>
						{/each}
						<span class="tabular-mono ml-auto text-mono-sm text-on-surface-variant">
							{visibleProducts.length}/{products.length}
						</span>
					</div>
				{/if}

				{#if loading}
					<div class="space-y-gutter-sm p-gutter-md" aria-hidden="true">
						{#each Array(5) as _, i (i)}
							<Skeleton class="h-10 w-full" />
						{/each}
					</div>
				{:else if products.length === 0}
					<div class="flex flex-col items-center px-gutter-lg py-gutter-xl text-center">
						<PackageOpen class="size-8 text-on-surface-variant" aria-hidden="true" />
						<h2 class="mt-gutter-md font-heading text-headline-md font-semibold">{tr('inventory.noProducts')}</h2>
						<p class="mt-gutter-xs text-body-sm text-on-surface-variant">
							{tr('inventory.noProductsHint')}
						</p>
						<Button size="sm" class="mt-gutter-md rounded-sm" onclick={openAddDialog}>
							<PackagePlus class="size-4" /> {tr('inventory.addProduct')}
						</Button>
					</div>
				{:else if visibleProducts.length === 0}
					<div class="px-gutter-lg py-gutter-xl text-center">
						<p class="font-heading text-title-md font-semibold">{tr('inventory.noMatching')}</p>
						<Button variant="outline" size="sm" class="mt-gutter-md rounded-sm" onclick={clearFilters}>
							{tr('inventory.clearFilters')}
						</Button>
					</div>
				{:else}
					<div class="overflow-x-auto">
						<table class="w-full border-collapse text-left" aria-label="Products and current stock">
							<thead class="border-b border-outline-variant bg-surface-container-low">
								<tr>
									<th scope="col" class="w-8 px-2 py-2"><span class="sr-only">Inspect</span></th>
									<th scope="col" class="px-gutter-sm py-2 text-label-sm font-semibold text-on-surface-variant uppercase">{tr('inventory.productSku')}</th>
									<th scope="col" class="px-gutter-sm py-2 text-right text-label-sm font-semibold text-on-surface-variant uppercase">{tr('inventory.stock')}</th>
									<th scope="col" class="px-gutter-sm py-2 text-right text-label-sm font-semibold text-on-surface-variant uppercase">{tr('inventory.reorder')}</th>
									<th scope="col" class="px-gutter-sm py-2 text-label-sm font-semibold text-on-surface-variant uppercase">{tr('common.status')}</th>
								</tr>
							</thead>
							<tbody class="divide-y divide-outline-variant">
								{#each visibleProducts as product (product.id)}
									{@const status = getStockStatus(product)}
									{@const isSelected = activeProduct?.id === product.id}
									{@const isExpanded = expandedRowId === product.id}
									<tr
										class="transition-colors {isSelected
											? 'bg-primary-tint/40'
											: 'hover:bg-surface-container-low'}"
									>
										<td class="px-2 py-2.5 text-center">
											<button
												type="button"
												aria-expanded={isExpanded}
												aria-label={`Inspect ${product.name}`}
												onclick={() => selectRow(product.id)}
												class="inline-flex size-7 cursor-pointer items-center justify-center rounded-sm text-on-surface-variant hover:bg-surface-container hover:text-on-surface"
											>
												<ChevronRight
													class="size-4 transition-transform duration-150 {isExpanded
														? 'rotate-90'
														: ''}"
													aria-hidden="true"
												/>
											</button>
										</td>
										<td class="px-gutter-sm py-2.5">
											<button
												type="button"
												aria-pressed={isSelected}
												onclick={() => selectRow(product.id)}
												class="w-full cursor-pointer text-left focus:outline-none focus-visible:underline"
											>
												<div class="text-body-sm font-semibold text-on-surface">{product.name}</div>
												<div class="tabular-mono text-mono-sm text-on-surface-variant">
													{product.sku} · Buy ₹{formatMinorUnits(product.costPriceMinor ?? 0)} · Sell ₹{formatMinorUnits(product.unitPriceMinor)}
												</div>
											</button>
										</td>
										<td
											class="tabular-mono px-gutter-sm py-2.5 text-right text-mono-sm font-semibold {status ===
											'Out'
												? 'text-error'
												: status === 'Low'
													? 'text-warning'
													: 'text-on-surface'}"
										>
											{product.stockOnHand}
										</td>
										<td class="tabular-mono px-gutter-sm py-2.5 text-right text-mono-sm text-on-surface-variant">
											{product.reorderLevel}
										</td>
										<td class="px-gutter-sm py-2.5">
											<Badge class={statusClass(status)}>{status}</Badge>
										</td>
									</tr>
									{#if isExpanded}
										<tr class="bg-surface-container-low">
											<td colspan={5} class="px-gutter-md py-gutter-sm text-body-sm">
												<div class="flex flex-wrap items-center justify-between gap-gutter-sm">
													<span class="tabular-mono text-mono-sm text-on-surface-variant">
														Buy ₹{formatMinorUnits(product.costPriceMinor ?? 0)} · Sell ₹{formatMinorUnits(product.unitPriceMinor)} / {product.unit} · GST {formatTaxRate(product.taxRateBps)}
													</span>
													<button
														type="button"
														onclick={(e) => {
															e.stopPropagation();
															openAdjustDialog(product);
														}}
														class="cursor-pointer text-label-sm font-semibold text-primary hover:underline"
													>
														{tr('inventory.adjustStock')}
													</button>
												</div>
											</td>
										</tr>
									{/if}
								{/each}
							</tbody>
						</table>
					</div>
				{/if}
			</section>

			<!-- Right: Selected Product Detail Panel (7/12) -->
			<section
				aria-label="Selected product details"
				class="flex flex-col gap-gutter-lg rounded-card border border-outline-variant bg-surface p-gutter-lg lg:col-span-7"
			>
				{#if activeProduct}
					{@const detailStatus = getStockStatus(activeProduct)}
					<div class="flex flex-wrap items-start justify-between gap-gutter-md border-b border-outline-variant pb-gutter-md">
						<div>
							<div class="flex items-center gap-gutter-sm">
								<h2 class="font-heading text-headline-md font-semibold text-on-surface">
									{activeProduct.name}
								</h2>
								<Badge class={statusClass(detailStatus)}>{detailStatus}</Badge>
							</div>
							<p class="tabular-mono mt-0.5 text-mono-sm text-on-surface-variant">
								SKU: {activeProduct.sku} · Unit: {activeProduct.unit}
							</p>
						</div>
						<div class="flex flex-wrap items-center gap-gutter-sm">
							<Button
								type="button"
								size="sm"
								variant="outline"
								class="rounded-sm"
								onclick={() => openEditDialog(activeProduct)}
							>
								<Pencil class="size-3.5" /> Edit
							</Button>
							<Button
								type="button"
								size="sm"
								variant="outline"
								class="rounded-sm"
								onclick={() => openAdjustDialog(activeProduct, 'in')}
							>
								<Plus class="size-4" /> {tr('inventory.stockIn')}
							</Button>
							<Button
								type="button"
								size="sm"
								variant="outline"
								class="rounded-sm"
								onclick={() => openAdjustDialog(activeProduct, 'out')}
							>
								<Minus class="size-4" /> {tr('inventory.stockOut')}
							</Button>
						</div>
					</div>

					<!-- Product Attribute Grid (Stitch 3-column layout) -->
					<dl class="grid grid-cols-1 gap-gutter-md sm:grid-cols-3">
						<div class="rounded-sm border border-outline-variant bg-surface-container-low p-gutter-sm">
							<dt class="text-label-sm font-semibold text-on-surface-variant uppercase">Purchase Price</dt>
							<dd class="tabular-mono mt-1 text-mono-md font-semibold text-on-surface">
								₹{formatMinorUnits(activeProduct.costPriceMinor ?? 0)}
							</dd>
						</div>
						<div class="rounded-sm border border-outline-variant bg-surface-container-low p-gutter-sm">
							<dt class="text-label-sm font-semibold text-on-surface-variant uppercase">Selling Price</dt>
							<dd class="tabular-mono mt-1 text-mono-md font-semibold text-on-surface">
								₹{formatMinorUnits(activeProduct.unitPriceMinor)}
							</dd>
							{#if formatPriceMargin(activeProduct.costPriceMinor ?? 0, activeProduct.unitPriceMinor)}
								<dd class="tabular-mono mt-0.5 text-label-sm text-on-surface-variant">
									{formatPriceMargin(activeProduct.costPriceMinor ?? 0, activeProduct.unitPriceMinor)}
								</dd>
							{/if}
						</div>
						<div class="rounded-sm border border-outline-variant bg-surface-container-low p-gutter-sm">
							<dt class="text-label-sm font-semibold text-on-surface-variant uppercase">{tr('inventory.stockOnHand')}</dt>
							<dd class="tabular-mono mt-1 text-mono-md font-semibold text-on-surface">
								{activeProduct.stockOnHand} {activeProduct.unit}
							</dd>
						</div>
						<div class="rounded-sm border border-outline-variant bg-surface-container-low p-gutter-sm">
							<dt class="text-label-sm font-semibold text-on-surface-variant uppercase">{tr('inventory.restockLevel')}</dt>
							<dd class="tabular-mono mt-1 text-mono-md font-semibold text-on-surface">
								{activeProduct.reorderLevel} {activeProduct.unit}
							</dd>
						</div>
						<div class="rounded-sm border border-outline-variant bg-surface-container-low p-gutter-sm">
							<dt class="text-label-sm font-semibold text-on-surface-variant uppercase">{tr('inventory.gstSlab')}</dt>
							<dd class="tabular-mono mt-1 text-mono-md font-semibold text-on-surface">
								{formatTaxRate(activeProduct.taxRateBps)}
							</dd>
						</div>
						<div class="rounded-sm border border-outline-variant bg-surface-container-low p-gutter-sm">
							<dt class="text-label-sm font-semibold text-on-surface-variant uppercase">{tr('inventory.stockValue')}</dt>
							<dd class="tabular-mono mt-1 text-mono-md font-semibold text-on-surface">
								₹{formatMinorUnits(activeProduct.unitPriceMinor * activeProduct.stockOnHand)}
							</dd>
						</div>
					</dl>

					<!-- Stitch Full Stock-Movement History Table (Paginated) -->
					<div id="full-history" class="flex flex-col gap-gutter-sm">
						<div class="flex items-center justify-between">
							<h3 class="font-heading text-title-md font-semibold text-on-surface">{tr('inventory.movementHistory')}</h3>
							<span class="tabular-mono text-mono-sm text-on-surface-variant">
								{#if movements.length === 0}
									0
								{:else}
									{movementPage * MOVEMENT_PAGE_SIZE + 1}–{Math.min((movementPage + 1) * MOVEMENT_PAGE_SIZE, movements.length)} / {movements.length}
								{/if}
							</span>
						</div>
						<div class="overflow-hidden rounded-card border border-outline-variant">
							<table class="w-full border-collapse text-left">
								<thead class="border-b border-outline-variant bg-surface-container-low">
									<tr>
										<th scope="col" class="px-gutter-md py-2 text-label-sm font-semibold text-on-surface-variant uppercase">{tr('common.date')}</th>
										<th scope="col" class="px-gutter-md py-2 text-label-sm font-semibold text-on-surface-variant uppercase">{tr('inventory.reference')}</th>
										<th scope="col" class="px-gutter-md py-2 text-label-sm font-semibold text-on-surface-variant uppercase">{tr('inventory.typeReason')}</th>
										<th scope="col" class="px-gutter-md py-2 text-right text-label-sm font-semibold text-on-surface-variant uppercase">{tr('common.qty')}</th>
										<th scope="col" class="px-gutter-md py-2 text-right text-label-sm font-semibold text-on-surface-variant uppercase">{tr('inventory.balance')}</th>
									</tr>
								</thead>
								<tbody class="divide-y divide-outline-variant">
									{#if movementsLoading}
										<tr>
											<td colspan={5} class="px-gutter-md py-gutter-md text-center text-body-sm text-on-surface-variant">
												{tr('inventory.loadingMovements')}
											</td>
										</tr>
									{:else if pagedMovements.length === 0}
										<tr>
											<td colspan={5} class="px-gutter-md py-gutter-md text-center text-body-sm text-on-surface-variant">
												No stock movements recorded yet for {activeProduct.sku}. Click <strong>Stock In</strong> above to record opening stock.
											</td>
										</tr>
									{:else}
										{#each pagedMovements as move (move.id)}
											<tr>
												<td class="tabular-mono px-gutter-md py-2 text-mono-sm text-on-surface-variant whitespace-nowrap">
													{formatMoveDate(move.createdAt)}
												</td>
												<td class="tabular-mono px-gutter-md py-2 text-mono-sm text-primary whitespace-nowrap">
													{move.refId ? move.refId.slice(0, 8).toUpperCase() : `ADJ-${move.id.slice(0, 4).toUpperCase()}`}
												</td>
												<td class="px-gutter-md py-2 text-body-sm text-on-surface">
													{move.reason}
												</td>
												<td
													class="tabular-mono px-gutter-md py-2 text-right text-mono-sm font-semibold {move.quantityDelta >
													0
														? 'text-success'
														: 'text-error'}"
												>
													{move.quantityDelta > 0 ? `+${move.quantityDelta}` : move.quantityDelta}
												</td>
												<td class="tabular-mono px-gutter-md py-2 text-right text-mono-sm text-on-surface">
													{move.balanceAfter}
												</td>
											</tr>
										{/each}
									{/if}
								</tbody>
							</table>
						</div>
						{#if movements.length > MOVEMENT_PAGE_SIZE}
							<div class="flex items-center justify-end gap-gutter-sm pt-1">
								<Button
									type="button"
									size="sm"
									variant="outline"
									class="h-7 rounded-sm px-gutter-sm text-label-sm"
									disabled={movementPage === 0}
									onclick={() => (movementPage = Math.max(0, movementPage - 1))}
								>
									{tr('common.previous')}
								</Button>
								<Button
									type="button"
									size="sm"
									variant="outline"
									class="h-7 rounded-sm px-gutter-sm text-label-sm"
									disabled={movementPage >= totalMovementPages - 1}
									onclick={() => (movementPage = Math.min(totalMovementPages - 1, movementPage + 1))}
								>
									{tr('common.next')}
								</Button>
							</div>
						{/if}
					</div>
				{:else}
					<div class="flex flex-col items-center justify-center py-gutter-xl text-center">
						<PackageOpen class="size-8 text-on-surface-variant" aria-hidden="true" />
						<p class="mt-gutter-sm font-heading text-title-md font-semibold text-on-surface">
							{tr('inventory.selectProduct')}
						</p>
						<p class="mt-gutter-xs text-body-sm text-on-surface-variant">
							{tr('inventory.selectProductHint')}
						</p>
					</div>
				{/if}
			</section>
		</div>
	</div>

<p class="sr-only" role="status" aria-live="polite">{announcement}</p>

<AddProductDialog
	bind:open={addOpen}
	mode={addMode}
	pending={addPending}
	bind:draft={addDraft}
	errors={addErrors}
	serverError={addServerError}
	onsubmit={submitProduct}
/>

<AdjustStockDialog
	bind:open={adjustOpen}
	pending={adjustPending}
	product={selectedProduct}
	bind:draft={adjustDraft}
	errors={adjustErrors}
	serverError={adjustServerError}
	onsubmit={submitAdjustment}
/>
