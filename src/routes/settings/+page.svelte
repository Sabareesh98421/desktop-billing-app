<script lang="ts">
	import { onMount } from 'svelte';
	import CheckCircle2 from '@lucide/svelte/icons/check-circle-2';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Plus from '@lucide/svelte/icons/plus';
	import Save from '@lucide/svelte/icons/save';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import AppShell from '$lib/components/app-shell.svelte';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import type { TaxSettings } from '$lib/domain';
	import { formatMinorUnits, formatTaxRate } from '$lib/features/inventory';
	import {
		INDIAN_STATES,
		calculateGstBreakdown,
		defaultTaxSettings,
		getTaxSettings,
		saveTaxSettings,
		validateFormulaExpression
	} from '$lib/features/settings';

	let settings = $state<TaxSettings>(defaultTaxSettings());
	let loading = $state(true);
	let saving = $state(false);
	let saveMessage = $state('');
	let saveError = $state('');
	let offlineNotice = $state(false);
	let showAdvanced = $state(false);

	// Simple add-rate form
	let newSlabName = $state('');
	let newSlabRate = $state('');
	let slabError = $state('');

	// Live preview state
	let samplePriceStr = $state('1000');
	let previewSlabId = $state('general-18');
	let previewInterstate = $state(false);

	let sgstPercentInput = $derived(String(settings.sgstShareBps / 100));
	let cgstPercentInput = $derived(String(settings.cgstShareBps / 100));

	let formulasValid = $derived(
		validateFormulaExpression(settings.sgstFormula) &&
			validateFormulaExpression(settings.cgstFormula) &&
			validateFormulaExpression(settings.igstFormula)
	);

	let activePreviewSlab = $derived(
		settings.slabs.find((s) => s.id === previewSlabId) ??
			settings.slabs.find((s) => s.isDefault) ??
			settings.slabs[0]
	);

	let previewMinor = $derived.by(() => {
		const trimmed = samplePriceStr.trim();
		if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) return 0;
		const [w, f = ''] = trimmed.split('.');
		return Number(w) * 100 + Number(f.padEnd(2, '0'));
	});

	let previewBreakdown = $derived(
		calculateGstBreakdown(
			previewMinor,
			activePreviewSlab ? activePreviewSlab.totalRateBps : 0,
			previewInterstate,
			settings
		)
	);

	onMount(() => {
		void load();
	});

	async function load() {
		loading = true;
		offlineNotice = false;
		const res = await getTaxSettings();
		loading = false;
		if (!res.ok) {
			offlineNotice = true;
			return;
		}
		settings = res.data;
		const def = settings.slabs.find((s) => s.isDefault) ?? settings.slabs[0];
		if (def) previewSlabId = def.id;
	}

	function setEqualSplit() {
		settings.splitMode = 'equal';
		settings.sgstShareBps = 5_000;
		settings.cgstShareBps = 5_000;
		settings.slabs = settings.slabs.map((slab) => {
			const sgst = Math.floor(slab.totalRateBps / 2);
			return { ...slab, sgstRateBps: sgst, cgstRateBps: slab.totalRateBps - sgst };
		});
	}

	function updateCustomSgstShare(raw: string) {
		const cleaned = raw.trim();
		if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return;
		const [w, f = ''] = cleaned.split('.');
		const bps = Number(w) * 100 + Number(f.padEnd(2, '0'));
		if (!Number.isSafeInteger(bps) || bps < 0 || bps > 10_000) return;
		settings.sgstShareBps = bps;
		settings.cgstShareBps = 10_000 - bps;
		settings.slabs = settings.slabs.map((slab) => {
			const sgst = Math.floor((slab.totalRateBps * bps + 5_000) / 10_000);
			return { ...slab, sgstRateBps: sgst, cgstRateBps: slab.totalRateBps - sgst };
		});
	}

	function setDefaultSlab(id: string) {
		settings.slabs = settings.slabs.map((s) => ({ ...s, isDefault: s.id === id }));
		previewSlabId = id;
	}

	function addSlab() {
		slabError = '';
		const name = newSlabName.trim();
		const rateRaw = newSlabRate.trim();
		if (!name) {
			slabError = 'Enter a rate name (e.g., Special 15%)';
			return;
		}
		if (!/^\d+(?:\.\d{1,2})?$/.test(rateRaw)) {
			slabError = 'Enter a GST % between 0 and 100';
			return;
		}
		const [w, f = ''] = rateRaw.split('.');
		const totalRateBps = Number(w) * 100 + Number(f.padEnd(2, '0'));
		if (totalRateBps > 10_000) {
			slabError = 'GST rate cannot exceed 100%';
			return;
		}
		const sgstRateBps =
			settings.splitMode === 'equal'
				? Math.floor(totalRateBps / 2)
				: Math.floor((totalRateBps * settings.sgstShareBps + 5_000) / 10_000);
		const cgstRateBps = totalRateBps - sgstRateBps;

		settings.slabs = [
			...settings.slabs,
			{ id: `slab-${Date.now()}`, name, totalRateBps, sgstRateBps, cgstRateBps, isDefault: false }
		];
		newSlabName = '';
		newSlabRate = '';
	}

	function removeSlab(id: string) {
		if (settings.slabs.length <= 1) return;
		const next = settings.slabs.filter((s) => s.id !== id);
		if (!next.some((s) => s.isDefault)) next[0] = { ...next[0], isDefault: true };
		settings.slabs = next;
	}

	async function handleSave() {
		if (saving) return;
		saveError = '';
		saveMessage = '';
		if (!formulasValid) {
			saveError = 'Invalid custom formula in Advanced settings.';
			return;
		}
		saving = true;
		const res = await saveTaxSettings(settings);
		saving = false;
		if (!res.ok) {
			saveError = res.error.message;
			return;
		}
		settings = res.data;
		saveMessage = 'GST settings saved.';
	}

	function handleShortcut(event: KeyboardEvent) {
		if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
			event.preventDefault();
			void handleSave();
		}
	}
</script>

<svelte:head>
	<title>Settings · GST · Desktop Billing</title>
</svelte:head>
<svelte:window onkeydown={handleShortcut} />

<AppShell title="Settings" subtitle="Store profile & simple GST rates" currentPath="/settings">
	<div class="space-y-gutter-lg pb-24 sm:pb-gutter-xl">
		<div class="flex flex-col gap-gutter-md sm:flex-row sm:items-end sm:justify-between">
			<div>
				<h1 class="font-heading text-headline-lg font-bold text-on-surface">Store & GST Settings</h1>
				<p class="mt-gutter-xs text-body-sm text-on-surface-variant">
					Pick your home state and GST rates. State GST (SGST) and Center GST (CGST) split 50 / 50 automatically.
				</p>
			</div>
			<Button class="hidden rounded-sm sm:inline-flex" disabled={saving || loading} onclick={handleSave}>
				<Save />
				{saving ? 'Saving…' : 'Save Settings (Ctrl+S)'}
			</Button>
		</div>

		{#if offlineNotice}
			<div class="rounded-card border border-warning bg-warning-container p-gutter-md text-body-sm text-on-warning-container" role="status">
				Preview mode: open the desktop app to save settings to your local database.
			</div>
		{/if}
		{#if saveError}
			<div class="rounded-card border border-error bg-error-container p-gutter-md text-body-sm text-on-error-container" role="alert">
				{saveError}
			</div>
		{/if}
		{#if saveMessage}
			<div class="flex items-center gap-gutter-sm rounded-card border border-success bg-success-container p-gutter-md text-body-sm text-on-success-container" role="status">
				<CheckCircle2 class="size-4 shrink-0" />
				{saveMessage}
			</div>
		{/if}

		<div class="grid gap-gutter-lg lg:grid-cols-12">
			<div class="space-y-gutter-lg lg:col-span-8">
				<!-- 1. Simple Store & Pricing -->
				<section class="space-y-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg">
					<h2 class="font-heading text-headline-md font-semibold text-on-surface">Store Details</h2>
					<div class="grid gap-gutter-md sm:grid-cols-2">
						<div class="space-y-gutter-xs">
							<Label for="company-name">Shop / Business Name</Label>
							<Input id="company-name" class="rounded-sm" bind:value={settings.companyName} maxlength={160} />
						</div>
						<div class="space-y-gutter-xs">
							<Label for="home-state">Your State</Label>
							<select
								id="home-state"
								bind:value={settings.homeState}
								class="flex h-10 w-full rounded-sm border border-outline-variant bg-surface px-gutter-sm text-body-md text-on-surface focus:border-primary focus:outline-none"
							>
								{#each INDIAN_STATES as st (st)}
									<option value={st}>{st}</option>
								{/each}
							</select>
						</div>
						<div class="space-y-gutter-xs">
							<Label for="gstin">GSTIN (optional)</Label>
							<Input
								id="gstin"
								class="tabular-mono rounded-sm uppercase"
								placeholder="33AABCU9603R1ZM"
								maxlength={15}
								bind:value={settings.gstin}
							/>
						</div>
						<div class="space-y-gutter-xs">
							<Label>How are your product prices entered?</Label>
							<div class="grid grid-cols-2 gap-gutter-sm">
								<Button
									type="button"
									size="sm"
									variant={settings.pricingMode === 'exclusive' ? 'default' : 'outline'}
									aria-pressed={settings.pricingMode === 'exclusive'}
									class="min-h-10 rounded-sm"
									onclick={() => (settings.pricingMode = 'exclusive')}
								>
									Add GST on top
								</Button>
								<Button
									type="button"
									size="sm"
									variant={settings.pricingMode === 'inclusive' ? 'default' : 'outline'}
									aria-pressed={settings.pricingMode === 'inclusive'}
									class="min-h-10 rounded-sm"
									onclick={() => (settings.pricingMode = 'inclusive')}
								>
									GST included
								</Button>
							</div>
						</div>
					</div>
				</section>

				<!-- 2. Simple GST Rates (Easy to update whenever Indian GST rates change) -->
				<section class="space-y-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg">
					<div>
						<h2 class="font-heading text-headline-md font-semibold text-on-surface">GST Rates</h2>
						<p class="mt-gutter-xs text-body-sm text-on-surface-variant">
							If the government updates a GST slab, add or remove rates here anytime.
						</p>
					</div>

					<div class="divide-y divide-outline-variant rounded-sm border border-outline-variant">
						{#each settings.slabs as slab (slab.id)}
							<div class="flex flex-wrap items-center justify-between gap-gutter-sm p-gutter-md">
								<div>
									<p class="font-medium text-on-surface">
										{slab.name}
										{#if slab.isDefault}
											<Badge class="ml-gutter-xs bg-primary-tint text-on-primary-tint">Default</Badge>
										{/if}
									</p>
									<p class="tabular-mono mt-gutter-xs text-label-sm text-on-surface-variant">
										Total {formatTaxRate(slab.totalRateBps)} → {formatTaxRate(slab.sgstRateBps)} State (SGST) + {formatTaxRate(slab.cgstRateBps)} Center (CGST)
									</p>
								</div>
								<div class="flex items-center gap-gutter-xs">
									<Button
										type="button"
										size="sm"
										variant={slab.isDefault ? 'default' : 'outline'}
										class="min-h-9 rounded-sm"
										onclick={() => setDefaultSlab(slab.id)}
									>
										{slab.isDefault ? 'Default' : 'Set Default'}
									</Button>
									<Button
										type="button"
										size="icon-sm"
										variant="ghost"
										class="min-h-9 min-w-9 rounded-sm"
										disabled={settings.slabs.length <= 1}
										aria-label={`Remove ${slab.name}`}
										onclick={() => removeSlab(slab.id)}
									>
										<Trash2 class="size-4" />
									</Button>
								</div>
							</div>
						{/each}
					</div>

					<div class="grid gap-gutter-sm pt-gutter-xs sm:grid-cols-3">
						<Input class="rounded-sm" aria-label="New GST rate name" placeholder="Rate name (e.g., Special 15%)" bind:value={newSlabName} />
						<Input class="tabular-mono rounded-sm" aria-label="GST percentage" inputmode="decimal" placeholder="Total GST % (e.g., 15)" bind:value={newSlabRate} />
						<Button type="button" variant="outline" class="min-h-10 rounded-sm" onclick={addSlab}>
							<Plus /> Add Rate
						</Button>
					</div>
					{#if slabError}
						<p class="text-label-sm text-error" role="alert">{slabError}</p>
					{/if}
				</section>

				<!-- 3. Progressive Disclosure: Advanced (Collapsed by Default!) -->
				<section class="rounded-card border border-outline-variant bg-surface">
					<button
						type="button"
						class="flex w-full cursor-pointer items-center justify-between p-gutter-lg text-left"
						aria-expanded={showAdvanced}
						onclick={() => (showAdvanced = !showAdvanced)}
					>
						<div>
							<h2 class="font-heading text-title-md font-semibold text-on-surface">
								Advanced: Custom State/Center Split & Rounding
							</h2>
							<p class="mt-gutter-xs text-label-sm text-on-surface-variant">
								Optional — only open if you need non-50/50 GST splits or ₹1 bill rounding.
							</p>
						</div>
						{#if showAdvanced}
							<ChevronDown class="size-5 shrink-0 text-on-surface-variant" />
						{:else}
							<ChevronRight class="size-5 shrink-0 text-on-surface-variant" />
						{/if}
					</button>

					{#if showAdvanced}
						<div class="space-y-gutter-md border-t border-outline-variant p-gutter-lg">
							<div class="grid gap-gutter-md sm:grid-cols-2">
								<div class="space-y-gutter-xs">
									<Label>State / Center Split</Label>
									<div class="grid grid-cols-2 gap-gutter-sm">
										<Button
											type="button"
											size="sm"
											variant={settings.splitMode === 'equal' ? 'default' : 'outline'}
											aria-pressed={settings.splitMode === 'equal'}
											class="min-h-10 rounded-sm"
											onclick={setEqualSplit}
										>
											50 / 50 (Standard)
										</Button>
										<Button
											type="button"
											size="sm"
											variant={settings.splitMode === 'custom' ? 'default' : 'outline'}
											aria-pressed={settings.splitMode === 'custom'}
											class="min-h-10 rounded-sm"
											onclick={() => (settings.splitMode = 'custom')}
										>
											Custom %
										</Button>
									</div>
								</div>

								<div class="space-y-gutter-xs">
									<Label for="rounding-mode">Bill Rounding</Label>
									<select
										id="rounding-mode"
										value={settings.roundToRupee ? 'nearest' : 'exact'}
										onchange={(e) => (settings.roundToRupee = e.currentTarget.value === 'nearest')}
										class="flex h-10 w-full rounded-sm border border-outline-variant bg-surface px-gutter-sm text-body-md"
									>
										<option value="exact">Exact Paise (₹0.01)</option>
										<option value="nearest">Round to Nearest ₹1</option>
									</select>
								</div>
							</div>

							{#if settings.splitMode === 'custom'}
								<div class="grid gap-gutter-md sm:grid-cols-2">
									<div class="space-y-gutter-xs">
										<Label for="sgst-share">State GST (SGST) Share (%)</Label>
										<Input
											id="sgst-share"
											class="tabular-mono rounded-sm"
											inputmode="decimal"
											value={sgstPercentInput}
											oninput={(e) => updateCustomSgstShare(e.currentTarget.value)}
										/>
									</div>
									<div class="space-y-gutter-xs">
										<Label for="cgst-share">Center GST (CGST) Share (%)</Label>
										<Input id="cgst-share" class="tabular-mono rounded-sm bg-surface-container-low" value={cgstPercentInput} readonly />
									</div>
								</div>
							{/if}
						</div>
					{/if}
				</section>
			</div>

			<!-- Right Column: Clean Live Example -->
			<aside class="lg:col-span-4">
				<div class="sticky top-[calc(var(--layout-topbar-height)+var(--space-page-margin))] space-y-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg">
					<h2 class="font-heading text-headline-md font-semibold text-on-surface">Quick Bill Check</h2>
					<div class="grid gap-gutter-sm sm:grid-cols-2 lg:grid-cols-1">
						<div class="space-y-gutter-xs">
							<Label for="preview-price">Sample Price (₹)</Label>
							<Input id="preview-price" class="tabular-mono rounded-sm" inputmode="decimal" bind:value={samplePriceStr} />
						</div>
						<div class="space-y-gutter-xs">
							<Label for="preview-slab">GST Rate</Label>
							<select
								id="preview-slab"
								bind:value={previewSlabId}
								class="flex h-10 w-full rounded-sm border border-outline-variant bg-surface px-gutter-sm text-body-md"
							>
								{#each settings.slabs as slab (slab.id)}
									<option value={slab.id}>{slab.name}</option>
								{/each}
							</select>
						</div>
					</div>
					<div class="grid grid-cols-2 gap-gutter-sm">
						<Button type="button" size="sm" variant={!previewInterstate ? 'default' : 'outline'} aria-pressed={!previewInterstate} class="min-h-10 rounded-sm" onclick={() => (previewInterstate = false)}>
							Same State
						</Button>
						<Button type="button" size="sm" variant={previewInterstate ? 'default' : 'outline'} aria-pressed={previewInterstate} class="min-h-10 rounded-sm" onclick={() => (previewInterstate = true)}>
							Other State
						</Button>
					</div>

					<dl class="space-y-gutter-sm rounded-sm border border-outline-variant bg-surface-container-low p-gutter-md text-body-sm">
						<div class="flex justify-between">
							<dt class="text-on-surface-variant">Base Amount</dt>
							<dd class="tabular-mono font-medium">₹{formatMinorUnits(previewBreakdown.taxableMinor)}</dd>
						</div>
						{#if !previewInterstate}
							<div class="flex justify-between">
								<dt class="text-on-surface-variant">State GST (SGST)</dt>
								<dd class="tabular-mono">+₹{formatMinorUnits(previewBreakdown.sgstMinor)}</dd>
							</div>
							<div class="flex justify-between">
								<dt class="text-on-surface-variant">Center GST (CGST)</dt>
								<dd class="tabular-mono">+₹{formatMinorUnits(previewBreakdown.cgstMinor)}</dd>
							</div>
						{:else}
							<div class="flex justify-between">
								<dt class="text-on-surface-variant">Inter-State GST (IGST)</dt>
								<dd class="tabular-mono">+₹{formatMinorUnits(previewBreakdown.igstMinor)}</dd>
							</div>
						{/if}
						<div class="flex justify-between border-t border-outline-variant pt-gutter-sm font-bold text-on-surface">
							<dt>Customer Pays</dt>
							<dd class="tabular-mono text-mono-md">₹{formatMinorUnits(previewBreakdown.totalMinor)}</dd>
						</div>
					</dl>
				</div>
			</aside>
		</div>

		<!-- Mobile Sticky Save Bar -->
		<div class="fixed inset-x-0 bottom-0 z-30 border-t border-outline-variant bg-surface p-gutter-md sm:hidden">
			<Button class="min-h-11 w-full rounded-sm" disabled={saving || loading} onclick={handleSave}>
				<Save />
				{saving ? 'Saving…' : 'Save Settings'}
			</Button>
		</div>
	</div>
</AppShell>
