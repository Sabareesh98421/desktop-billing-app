<script lang="ts">
	import Minus from '@lucide/svelte/icons/minus';
	import Plus from '@lucide/svelte/icons/plus';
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
	import type { Product } from '$lib/domain';
	import type { FormErrors, StockAdjustmentDraft, StockAdjustmentField } from './presentation';

	let {
		open = $bindable(false),
		pending = false,
		product = null,
		draft = $bindable<StockAdjustmentDraft>(),
		errors = {},
		serverError = '',
		onsubmit
	}: {
		open: boolean;
		pending: boolean;
		product: Product | null;
		draft: StockAdjustmentDraft;
		errors: FormErrors<StockAdjustmentField>;
		serverError: string;
		onsubmit: (event: SubmitEvent) => void;
	} = $props();

	function getOpen() {
		return open;
	}
	function setOpen(next: boolean) {
		if (!pending) open = next;
	}
</script>

<Dialog bind:open={getOpen, setOpen}>
	<DialogContent class="gap-gutter-lg rounded-card sm:max-w-md" showCloseButton={!pending}>
		<DialogHeader>
			<DialogTitle class="font-heading text-headline-md">Adjust Stock</DialogTitle>
			<DialogDescription class="text-body-sm text-on-surface-variant">
				{#if product}
					{product.name} · Current stock:
					<span class="tabular-mono font-semibold">{product.stockOnHand} {product.unit}</span>
				{/if}
			</DialogDescription>
		</DialogHeader>
		<form class="space-y-gutter-md" {onsubmit} novalidate>
			{#if serverError}
				<div class="rounded-sm border border-error bg-error-container p-gutter-sm text-body-sm text-on-error-container" role="alert">
					{serverError}
				</div>
			{/if}
			<fieldset>
				<legend class="text-sm font-medium">Movement type</legend>
				<div class="mt-gutter-xs grid grid-cols-2 gap-gutter-sm">
					<Button type="button" variant={draft.direction === 'in' ? 'default' : 'outline'} class="rounded-sm" aria-pressed={draft.direction === 'in'} onclick={() => (draft.direction = 'in')}>
						<Plus /> Receipt
					</Button>
					<Button type="button" variant={draft.direction === 'out' ? 'default' : 'outline'} class="rounded-sm" aria-pressed={draft.direction === 'out'} onclick={() => (draft.direction = 'out')}>
						<Minus /> Issue
					</Button>
				</div>
			</fieldset>
			<div class="space-y-gutter-xs">
				<Label for="adjust-quantity">Quantity</Label>
				<Input id="adjust-quantity" class="tabular-mono rounded-sm" inputmode="numeric" placeholder="0" bind:value={draft.quantity} aria-invalid={!!errors.quantity} aria-describedby={errors.quantity ? 'adjust-quantity-error' : undefined} />
				{#if errors.quantity}<p id="adjust-quantity-error" class="text-label-sm text-error">{errors.quantity}</p>{/if}
			</div>
			<div class="space-y-gutter-xs">
				<Label for="adjust-reason">Reason</Label>
				<Input id="adjust-reason" class="rounded-sm" placeholder={draft.direction === 'in' ? 'Opening stock, purchase…' : 'Sale, damage…'} bind:value={draft.reason} maxlength={500} aria-invalid={!!errors.reason} aria-describedby={errors.reason ? 'adjust-reason-error' : undefined} />
				{#if errors.reason}<p id="adjust-reason-error" class="text-label-sm text-error">{errors.reason}</p>{/if}
			</div>
			<div class="flex flex-col-reverse gap-gutter-sm border-t border-outline-variant pt-gutter-md sm:flex-row sm:justify-end">
				<Button type="button" variant="outline" class="rounded-sm" disabled={pending} onclick={() => (open = false)}>Cancel</Button>
				<Button type="submit" class="rounded-sm" disabled={pending}>{pending ? 'Adjusting…' : 'Apply Adjustment'}</Button>
			</div>
		</form>
	</DialogContent>
</Dialog>
