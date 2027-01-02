<script lang="ts">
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
	import {
		PRODUCT_UNIT_GROUPS,
		QUICK_UNIT_PICKS,
		formatPriceMargin,
		parseDecimalToMinor,
		type FormErrors,
		type ProductDraft,
		type ProductField
	} from './presentation';

	let {
		open = $bindable(false),
		mode = 'add',
		pending = false,
		draft = $bindable<ProductDraft>(),
		errors = {},
		serverError = '',
		onsubmit
	}: {
		open: boolean;
		mode?: 'add' | 'edit';
		pending: boolean;
		draft: ProductDraft;
		errors: FormErrors<ProductField>;
		serverError: string;
		onsubmit: (event: SubmitEvent) => void;
	} = $props();

	function getOpen() {
		return open;
	}
	function setOpen(next: boolean) {
		if (!pending) open = next;
	}

	let marginLabel = $derived.by(() => {
		const rawCost = (draft.costPrice ?? '').trim();
		const costMinor = rawCost === '' ? 0 : parseDecimalToMinor(rawCost);
		const sellMinor = parseDecimalToMinor(draft.unitPrice);
		if (costMinor === null || sellMinor === null) return null;
		return formatPriceMargin(costMinor, sellMinor);
	});
	let marginNegative = $derived(marginLabel?.includes('(-') ?? false);
</script>

<Dialog bind:open={getOpen, setOpen}>
	<DialogContent
		class="max-h-[calc(100dvh-var(--layout-topbar-height))] gap-gutter-lg overflow-y-auto rounded-card sm:max-w-xl"
		showCloseButton={!pending}
	>
		<DialogHeader>
			<DialogTitle class="font-heading text-headline-md">
				{mode === 'edit' ? 'Edit Product' : 'Add Product'}
			</DialogTitle>
			<DialogDescription class="text-body-sm text-on-surface-variant">
				{mode === 'edit'
					? 'Update product SKU, Electrical & Plumbing unit, price, GST slab, or reorder level. Stock balance stays intact.'
					: 'Create a catalog item. Stock starts at zero; use Stock In to record a receipt.'}
			</DialogDescription>
		</DialogHeader>
		<form class="space-y-gutter-md" {onsubmit} novalidate>
			{#if serverError}
				<div class="rounded-sm border border-error bg-error-container p-gutter-sm text-body-sm text-on-error-container" role="alert">
					{serverError}
				</div>
			{/if}
			<div class="space-y-gutter-xs">
				<Label for="product-name">Product name</Label>
				<Input id="product-name" class="rounded-sm" bind:value={draft.name} maxlength={200} aria-invalid={!!errors.name} aria-describedby={errors.name ? 'product-name-error' : undefined} />
				{#if errors.name}<p id="product-name-error" class="text-label-sm text-error">{errors.name}</p>{/if}
			</div>
			<div class="grid gap-gutter-md sm:grid-cols-2">
				<div class="space-y-gutter-xs">
					<Label for="product-sku">SKU</Label>
					<Input id="product-sku" class="tabular-mono rounded-sm" bind:value={draft.sku} maxlength={64} aria-invalid={!!errors.sku} aria-describedby={errors.sku ? 'product-sku-error' : undefined} />
					{#if errors.sku}<p id="product-sku-error" class="text-label-sm text-error">{errors.sku}</p>{/if}
				</div>
				<div class="space-y-gutter-xs">
					<Label for="product-unit">Unit (Electrical & Plumbing)</Label>
					<select
						id="product-unit"
						bind:value={draft.unit}
						aria-invalid={!!errors.unit}
						aria-describedby={errors.unit ? 'product-unit-error' : undefined}
						class="flex h-9 w-full rounded-sm border border-outline-variant bg-surface px-2.5 text-body-md text-on-surface focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
					>
						{#each PRODUCT_UNIT_GROUPS as group (group.label)}
							<optgroup label={group.label}>
								{#each group.units as u (u.value)}
									<option value={u.value}>{u.label}</option>
								{/each}
							</optgroup>
						{/each}
					</select>
					<div class="flex flex-wrap gap-1 pt-gutter-xs">
						{#each QUICK_UNIT_PICKS as pick (pick)}
							<Button
								type="button"
								size="sm"
								variant={draft.unit === pick ? 'default' : 'outline'}
								class="h-6 rounded-sm px-2 text-label-sm uppercase"
								onclick={() => (draft.unit = pick)}
							>
								{pick}
							</Button>
						{/each}
					</div>
					{#if errors.unit}<p id="product-unit-error" class="text-label-sm text-error">{errors.unit}</p>{/if}
				</div>
				<div class="space-y-gutter-xs sm:col-span-2">
					<div class="grid gap-gutter-md sm:grid-cols-2">
						<div class="space-y-gutter-xs">
							<Label for="product-cost-price">Purchase Price (₹)</Label>
							<Input
								id="product-cost-price"
								class="tabular-mono rounded-sm"
								inputmode="decimal"
								placeholder="0.00"
								bind:value={draft.costPrice}
								aria-invalid={!!errors.costPrice}
								aria-describedby={errors.costPrice ? 'product-cost-price-error' : undefined}
							/>
							{#if errors.costPrice}<p id="product-cost-price-error" class="text-label-sm text-error">{errors.costPrice}</p>{/if}
						</div>
						<div class="space-y-gutter-xs">
							<Label for="product-price">Selling Price (₹)</Label>
							<Input
								id="product-price"
								class="tabular-mono rounded-sm"
								inputmode="decimal"
								placeholder="0.00"
								bind:value={draft.unitPrice}
								aria-invalid={!!errors.unitPrice}
								aria-describedby={errors.unitPrice ? 'product-price-error' : undefined}
							/>
							{#if errors.unitPrice}<p id="product-price-error" class="text-label-sm text-error">{errors.unitPrice}</p>{/if}
						</div>
					</div>
					{#if marginLabel}
						<p class="tabular-mono text-label-sm font-semibold {marginNegative ? 'text-error' : 'text-success'}">
							{marginLabel}
						</p>
					{/if}
				</div>
				<div class="space-y-gutter-xs sm:col-span-2">
					<Label for="product-tax">GST Slab / Tax rate (%)</Label>
					<Input id="product-tax" class="tabular-mono rounded-sm" inputmode="decimal" bind:value={draft.taxRate} aria-invalid={!!errors.taxRate} aria-describedby={errors.taxRate ? 'product-tax-error' : undefined} />
					<div class="flex flex-wrap gap-gutter-xs pt-gutter-xs">
						{#each ['0', '5', '12', '18', '28'] as slab (slab)}
							<Button type="button" size="sm" variant={draft.taxRate === slab ? 'default' : 'outline'} class="h-7 rounded-sm px-gutter-sm text-label-sm" onclick={() => (draft.taxRate = slab)}>
								{slab}%
							</Button>
						{/each}
					</div>
					{#if errors.taxRate}<p id="product-tax-error" class="text-label-sm text-error">{errors.taxRate}</p>{/if}
				</div>
			</div>
			<div class="space-y-gutter-xs">
				<Label for="product-reorder">Re-stock alert level</Label>
				<Input id="product-reorder" class="tabular-mono rounded-sm" inputmode="numeric" bind:value={draft.reorderLevel} aria-invalid={!!errors.reorderLevel} aria-describedby={errors.reorderLevel ? 'product-reorder-error' : 'product-reorder-hint'} />
				{#if errors.reorderLevel}
					<p id="product-reorder-error" class="text-label-sm text-error">{errors.reorderLevel}</p>
				{:else}
					<p id="product-reorder-hint" class="text-label-sm text-on-surface-variant">
						Minimum stock before a Low Stock alert triggers. Example: enter 5 to get alerted when 5 or fewer units remain (enter 0 to turn off).
					</p>
				{/if}
			</div>
			<div class="flex flex-col-reverse gap-gutter-sm border-t border-outline-variant pt-gutter-md sm:flex-row sm:justify-end">
				<Button type="button" variant="outline" class="rounded-sm" disabled={pending} onclick={() => (open = false)}>Cancel</Button>
				<Button type="submit" class="rounded-sm" disabled={pending}>
					{pending ? 'Saving…' : mode === 'edit' ? 'Save Changes' : 'Save Product'}
				</Button>
			</div>
		</form>
	</DialogContent>
</Dialog>
