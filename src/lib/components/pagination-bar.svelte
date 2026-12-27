<script lang="ts">
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import { buildVisiblePageNumbers } from './pagination';

	let {
		totalItems,
		page = $bindable(1),
		pageSize = $bindable(15),
		pageSizes = [10, 15, 25, 50],
		itemLabel = 'items',
		compact = false
	}: {
		totalItems: number;
		page: number;
		pageSize: number;
		pageSizes?: number[];
		itemLabel?: string;
		compact?: boolean;
	} = $props();

	let totalPages = $derived(Math.max(1, Math.ceil(totalItems / Math.max(1, pageSize))));
	let safePage = $derived(Math.min(Math.max(1, page), totalPages));
	let startIndex = $derived(totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1);
	let endIndex = $derived(Math.min(totalItems, safePage * pageSize));
	let pageTokens = $derived(buildVisiblePageNumbers(safePage, totalPages));

	function goTo(next: number) {
		page = Math.min(Math.max(1, next), totalPages);
	}
</script>

{#if totalItems > 0}
	<div
		class="flex flex-wrap items-center justify-between gap-gutter-sm border-t border-outline-variant bg-surface-container-low {compact
			? 'px-gutter-sm py-2'
			: 'px-gutter-md py-gutter-sm'}"
		role="navigation"
		aria-label="Pagination"
	>
		<div class="flex flex-wrap items-center gap-gutter-sm text-label-sm text-on-surface-variant">
			<span class="tabular-mono text-mono-sm">
				Showing <strong class="text-on-surface">{startIndex}–{endIndex}</strong> of
				<strong class="text-on-surface">{totalItems}</strong>
				{itemLabel}
			</span>
			{#if !compact && pageSizes.length > 1}
				<label class="inline-flex items-center gap-1.5">
					<span>Rows:</span>
					<select
						aria-label="Rows per page"
						value={pageSize}
						onchange={(e) => {
							pageSize = Number(e.currentTarget.value);
							page = 1;
						}}
						class="tabular-mono h-7 rounded-sm border border-outline-variant bg-surface px-1.5 text-mono-sm text-on-surface focus:border-primary focus:outline-none"
					>
						{#each pageSizes as size (size)}
							<option value={size}>{size}</option>
						{/each}
					</select>
				</label>
			{/if}
		</div>

		{#if totalPages > 1}
			<div class="flex items-center gap-1">
				<button
					type="button"
					disabled={safePage <= 1}
					onclick={() => goTo(safePage - 1)}
					aria-label="Previous page"
					class="inline-flex h-7 cursor-pointer items-center gap-0.5 rounded-sm border border-outline-variant bg-surface px-2 text-label-sm font-semibold text-on-surface hover:bg-surface-container disabled:cursor-not-allowed disabled:opacity-45"
				>
					<ChevronLeft class="size-3.5" aria-hidden="true" />
					<span class="hidden sm:inline">Prev</span>
				</button>

				{#each pageTokens as tok, i (`${tok}-${i}`)}
					{#if tok === 'ellipsis'}
						<span class="px-1 text-label-sm text-on-surface-variant">…</span>
					{:else}
						<button
							type="button"
							aria-current={tok === safePage ? 'page' : undefined}
							onclick={() => goTo(tok)}
							class="tabular-mono inline-flex h-7 min-w-7 cursor-pointer items-center justify-center rounded-sm border px-1.5 text-mono-sm font-semibold transition-colors {tok ===
							safePage
								? 'border-primary bg-primary text-on-primary'
								: 'border-outline-variant bg-surface text-on-surface hover:bg-surface-container'}"
						>
							{tok}
						</button>
					{/if}
				{/each}

				<button
					type="button"
					disabled={safePage >= totalPages}
					onclick={() => goTo(safePage + 1)}
					aria-label="Next page"
					class="inline-flex h-7 cursor-pointer items-center gap-0.5 rounded-sm border border-outline-variant bg-surface px-2 text-label-sm font-semibold text-on-surface hover:bg-surface-container disabled:cursor-not-allowed disabled:opacity-45"
				>
					<span class="hidden sm:inline">Next</span>
					<ChevronRight class="size-3.5" aria-hidden="true" />
				</button>
			</div>
		{/if}
	</div>
{/if}
