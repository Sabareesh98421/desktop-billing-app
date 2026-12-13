<script lang="ts">
	import { onMount } from 'svelte';
	import CheckCircle2 from '@lucide/svelte/icons/check-circle-2';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import LayoutGrid from '@lucide/svelte/icons/layout-grid';
	import Pin from '@lucide/svelte/icons/pin';
	import Play from '@lucide/svelte/icons/play';
	import ShieldCheck from '@lucide/svelte/icons/shield-check';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import AppShell from '$lib/components/app-shell.svelte';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import type { Invoice, Product } from '$lib/domain';
	import { runAgentQuery, type AgentQueryResult } from '$lib/features/agent/engine';
	import { listInvoices } from '$lib/features/billing';
	import { listProducts } from '$lib/features/inventory';
	import { loadGeneralPreferences } from '$lib/features/settings';
	import { getAppLanguage, tr } from '$lib/i18n/state.svelte';
	import { loadPageState, savePageState } from '$lib/state/persist';

	interface HistoryEntry extends AgentQueryResult {
		sqlOpen: boolean;
		evalOpen: boolean;
		pinned: boolean;
	}

	let aiEnabled = $state(false);
	let products = $state<Product[]>([]);
	let invoices = $state<Invoice[]>([]);
	let query = $state('');
	let running = $state(false);
	let history = $state<HistoryEntry[]>([]);
	let stateHydrated = $state(false);
	let offlineNotice = $state(false);

	let quickPrompts = $derived(
		getAppLanguage() === 'ta'
			? ['மொத்த இருப்பு எவ்வளவு?', 'இன்றைய விற்பனை', 'குறைந்த இருப்பு பொருட்கள்', 'சமீபத்திய பில்கள்']
			: ['How much stock do we have?', "Today's total sales", 'Low Stock SKUs', 'Recent posted invoices']
	);

	function syncPrefs() {
		aiEnabled = loadGeneralPreferences().aiEnabled;
	}

	$effect(() => {
		if (!stateHydrated) return;
		savePageState('agent', { query, history: history.slice(0, 30) });
	});

	onMount(() => {
		const saved = loadPageState<{ query: string; history: HistoryEntry[] }>('agent', {
			query: '',
			history: []
		});
		query = saved.query;
		history = Array.isArray(saved.history) ? saved.history : [];
		stateHydrated = true;
		syncPrefs();
		void loadData();
		window.addEventListener('desktop-billing:prefs-changed', syncPrefs);
		window.addEventListener('storage', syncPrefs);
		return () => {
			window.removeEventListener('desktop-billing:prefs-changed', syncPrefs);
			window.removeEventListener('storage', syncPrefs);
		};
	});

	async function loadData(): Promise<boolean> {
		const [pRes, iRes] = await Promise.all([listProducts(), listInvoices()]);
		if (!pRes.ok || !iRes.ok) {
			offlineNotice = true;
			return false;
		}
		offlineNotice = false;
		products = pRes.data;
		invoices = iRes.data;
		return true;
	}

	async function runPrompt(raw: string) {
		const q = raw.trim();
		if (!q || running) return;
		running = true;
		const ok = await loadData();
		running = false;
		if (!ok) return;
		const res = runAgentQuery(q, products, invoices, getAppLanguage());
		history = [{ ...res, sqlOpen: false, evalOpen: false, pinned: false }, ...history];
		query = '';
	}

	function toggleSql(id: string) {
		history = history.map((h) => (h.id === id ? { ...h, sqlOpen: !h.sqlOpen } : h));
	}

	function toggleEval(id: string) {
		history = history.map((h) => (h.id === id ? { ...h, evalOpen: !h.evalOpen } : h));
	}

	function togglePin(id: string) {
		history = history.map((h) => (h.id === id ? { ...h, pinned: !h.pinned } : h));
	}

	let pinnedWidgets = $derived(history.filter((h) => h.pinned));
</script>

<svelte:head>
	<title>{tr('agent.title')} · Desktop Billing</title>
</svelte:head>

<AppShell title={tr('agent.title')} subtitle={tr('agent.subtitle')} currentPath="/agent">
	<div class="space-y-gutter-lg">
		<div class="flex flex-col gap-gutter-md sm:flex-row sm:items-end sm:justify-between">
			<div>
				<h1 class="font-heading text-headline-lg font-bold text-on-surface">{tr('agent.title')}</h1>
				<p class="mt-gutter-xs text-body-sm text-on-surface-variant">{tr('agent.subtitle')}</p>
			</div>
			<Badge class="bg-success-container text-on-success-container">
				<ShieldCheck class="size-3.5" /> {tr('agent.sandboxBadge')}
			</Badge>
		</div>

		{#if !aiEnabled}
			<div class="flex flex-wrap items-center justify-between gap-gutter-sm rounded-card border border-warning bg-warning-container p-gutter-md text-body-sm text-on-warning-container" role="status">
				<span>{tr('agent.aiDisabledNotice')}</span>
				<Button href="/settings#general" size="sm" variant="outline" class="rounded-sm bg-surface">
					{tr('agent.openSettingsGeneral')}
				</Button>
			</div>
		{/if}

		{#if offlineNotice}
			<div class="rounded-card border border-warning bg-warning-container p-gutter-md text-body-sm text-on-warning-container" role="alert">
				{tr('agent.offlineError')}
			</div>
		{/if}

		<!-- Prompt Input & Quick Chips -->
		<section class="space-y-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg">
			<form
				class="flex flex-col gap-gutter-sm sm:flex-row"
				onsubmit={(e) => {
					e.preventDefault();
					void runPrompt(query);
				}}
			>
				<Input
					aria-label={tr('agent.inputPlaceholder')}
					placeholder={tr('agent.inputPlaceholder')}
					class="rounded-sm"
					bind:value={query}
				/>
				<Button type="submit" class="min-h-10 rounded-sm" disabled={running}>
					<Play class="size-4" /> {running ? '…' : tr('agent.runBtn')}
				</Button>
			</form>

			<div class="flex flex-wrap gap-gutter-xs">
				{#each quickPrompts as chip (chip)}
					<Button
						type="button"
						size="sm"
						variant="outline"
						class="rounded-sm text-label-sm"
						disabled={running}
						onclick={() => void runPrompt(chip)}
					>
						<Sparkles class="size-3.5 text-primary" /> {chip}
					</Button>
				{/each}
			</div>
		</section>

		<!-- Pinned Custom Dashboard Widgets -->
		{#if pinnedWidgets.length > 0}
			<section class="space-y-gutter-sm">
				<div class="flex items-center gap-gutter-xs text-label-lg font-semibold text-on-surface">
					<LayoutGrid class="size-4 text-primary" />
					<span>{tr('agent.pinnedTitle')} ({pinnedWidgets.length})</span>
				</div>
				<div class="grid gap-gutter-md sm:grid-cols-2 lg:grid-cols-3">
					{#each pinnedWidgets as w (w.id)}
						<article class="space-y-gutter-xs rounded-card border border-primary/30 bg-surface p-gutter-md">
							<div class="flex items-start justify-between gap-gutter-xs">
								<p class="text-label-lg font-semibold text-primary">{w.prompt}</p>
								<Button type="button" size="sm" variant="ghost" class="h-6 px-1.5 text-label-sm" onclick={() => togglePin(w.id)}>
									{tr('agent.unpinBtn')}
								</Button>
							</div>
							<p class="text-body-sm text-on-surface">{w.summary}</p>
						</article>
					{/each}
				</div>
			</section>
		{/if}

		<!-- Results + Collapsible SQL + Internal Eval Breakdown + Pin Action -->
		<section class="space-y-gutter-md">
			{#if history.length === 0}
				<div class="rounded-card border border-outline-variant bg-surface p-gutter-xl text-center text-body-sm text-on-surface-variant">
					{tr('agent.emptyHint')}
				</div>
			{:else}
				{#each history as item (item.id)}
					<article class="space-y-gutter-sm rounded-card border border-outline-variant bg-surface p-gutter-lg">
						<div class="flex flex-wrap items-start justify-between gap-gutter-sm">
							<div class="flex flex-wrap items-center gap-gutter-sm">
								<p class="font-heading text-title-md font-semibold text-on-surface">{item.prompt}</p>
								<Badge
									class={item.evalReport.status === 'pass'
										? 'bg-success-container text-on-success-container'
										: 'bg-error-container text-on-error-container'}
								>
									{#if item.evalReport.status === 'pass'}
										<CheckCircle2 class="size-3.5" />
									{:else}
										<TriangleAlert class="size-3.5" />
									{/if}
									Eval {item.evalReport.passedCount}/{item.evalReport.totalCount}
								</Badge>
							</div>
							{#if !item.blocked}
								<Button
									type="button"
									size="sm"
									variant={item.pinned ? 'default' : 'outline'}
									class="rounded-sm"
									onclick={() => togglePin(item.id)}
								>
									<Pin class="size-3.5" />
									{item.pinned ? tr('agent.pinnedBtn') : tr('agent.pinBtn')}
								</Button>
							{/if}
						</div>

						<p class="text-body-md text-on-surface">{item.summary}</p>

						{#if item.metrics.length > 0}
							<div class="flex flex-wrap gap-gutter-sm">
								{#each item.metrics as m (m.label)}
									<div class="rounded-sm border border-outline-variant bg-surface-container-low px-gutter-sm py-1.5">
										<span class="block text-label-sm text-on-surface-variant uppercase">{m.label}</span>
										<span class="tabular-mono text-mono-md font-semibold text-on-surface">{m.value}</span>
									</div>
								{/each}
							</div>
						{/if}

						<div class="flex flex-wrap items-center gap-gutter-md pt-gutter-xs">
							<button
								type="button"
								onclick={() => toggleEval(item.id)}
								aria-expanded={item.evalOpen}
								class="inline-flex cursor-pointer items-center gap-1 text-label-sm font-semibold text-primary hover:underline"
							>
								{#if item.evalOpen}
									<ChevronDown class="size-3.5" />
								{:else}
									<ChevronRight class="size-3.5" />
								{/if}
								{tr('agent.evalChecks')} ({item.evalReport.passedCount}/{item.evalReport.totalCount})
							</button>

							<button
								type="button"
								onclick={() => toggleSql(item.id)}
								aria-expanded={item.sqlOpen}
								class="inline-flex cursor-pointer items-center gap-1 text-label-sm font-semibold text-on-surface-variant hover:text-primary hover:underline"
							>
								{#if item.sqlOpen}
									<ChevronDown class="size-3.5" />
								{:else}
									<ChevronRight class="size-3.5" />
								{/if}
								{tr('agent.generatedSql')}
							</button>
						</div>

						{#if item.evalOpen}
							<ul class="space-y-1.5 rounded-sm border border-outline-variant bg-surface-container-low p-gutter-sm text-body-sm">
								{#each item.evalReport.checks as chk (chk.id)}
									<li class="flex items-start gap-gutter-xs">
										{#if chk.passed}
											<CheckCircle2 class="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
										{:else}
											<TriangleAlert class="mt-0.5 size-4 shrink-0 text-error" aria-hidden="true" />
										{/if}
										<span>
											<strong>{chk.label}:</strong> {chk.detail}
										</span>
									</li>
								{/each}
							</ul>
						{/if}

						{#if item.sqlOpen}
							<pre class="tabular-mono overflow-x-auto whitespace-pre-wrap rounded-sm border border-outline-variant bg-surface-container-low p-gutter-md text-mono-sm leading-relaxed text-on-surface">{item.sqlPreview}</pre>
						{/if}
					</article>
				{/each}
			{/if}
		</section>
	</div>
</AppShell>
