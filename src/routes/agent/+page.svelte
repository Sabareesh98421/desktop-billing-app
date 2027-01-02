<script lang="ts">
	import { onMount } from 'svelte';
	import CheckCircle2 from '@lucide/svelte/icons/check-circle-2';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Database from '@lucide/svelte/icons/database';
	import LayoutGrid from '@lucide/svelte/icons/layout-grid';
	import Pin from '@lucide/svelte/icons/pin';
	import Play from '@lucide/svelte/icons/play';
	import ShieldCheck from '@lucide/svelte/icons/shield-check';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import {
		runExecutedSqlAgentQuery,
		type AgentExecutionMode
	} from '$lib/features/agent/engine';
	import { loadGeneralPreferences } from '$lib/features/settings';
	import { getAppLanguage, tr } from '$lib/i18n/state.svelte';
	import { agentHistoryStore } from '$lib/state/agent-history.svelte';
	import { loadPageState, savePageStateDebounced } from '$lib/state/persist';

	let aiEnabled = $state(false);
	let query = $state('');
	let running = $state(false);
	let stateHydrated = $state(false);
	let offlineNotice = $state(false);

	let history = $derived(agentHistoryStore.entries);
	let pinnedWidgets = $derived(agentHistoryStore.pinned);

	let quickPrompts = $derived(
		getAppLanguage() === 'ta'
			? ['மொத்த இருப்பு எவ்வளவு?', 'இன்றைய விற்பனை', 'குறைந்த இருப்பு பொருட்கள்', 'சமீபத்திய பில்கள்']
			: ['How much stock do we have?', "Today's total sales", 'Low Stock SKUs', 'Recent posted invoices']
	);

	function modeLabel(mode: AgentExecutionMode): string {
		if (mode === 'deterministic-sql') return 'Executed SQL';
		if (mode === 'local-llm-sql') return 'Local AI SQL';
		if (mode === 'blocked') return 'Blocked';
		return 'Offline Preview';
	}

	function evalBadgeText(status: string, passed: number, total: number): string {
		if (status === 'verified') return `Verified ${passed}/${total}`;
		if (status === 'failed') return `Failed ${passed}/${total}`;
		return 'Unverified';
	}

	function syncPrefs() {
		aiEnabled = loadGeneralPreferences().aiEnabled;
	}

	$effect(() => {
		if (!stateHydrated) return;
		savePageStateDebounced('agent', { query });
	});

	onMount(() => {
		agentHistoryStore.hydrate();
		const saved = loadPageState<{ query: string }>('agent', { query: '' });
		query = saved.query;
		stateHydrated = true;
		syncPrefs();
		window.addEventListener('desktop-billing:prefs-changed', syncPrefs);
		window.addEventListener('storage', syncPrefs);
		return () => {
			window.removeEventListener('desktop-billing:prefs-changed', syncPrefs);
			window.removeEventListener('storage', syncPrefs);
		};
	});

	async function runPrompt(raw: string) {
		const q = raw.trim();
		if (!q || running) return;
		running = true;
		const res = await runExecutedSqlAgentQuery(q, { lang: getAppLanguage() });
		running = false;
		offlineNotice = res.mode === 'offline-preview' && !res.sqlPreview.startsWith('-- No SQL generated');
		agentHistoryStore.add(res);
		query = '';
	}
</script>

<svelte:head>
	<title>{tr('agent.title')} · Desktop Billing</title>
</svelte:head>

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
								<Button type="button" size="sm" variant="ghost" class="h-6 px-1.5 text-label-sm" onclick={() => agentHistoryStore.togglePin(w.id)}>
									{tr('agent.unpinBtn')}
								</Button>
							</div>
							<p class="text-body-sm text-on-surface">{w.summary}</p>
						</article>
					{/each}
				</div>
			</section>
		{/if}

		<!-- Results + Collapsible SQL + SQLite Rows + Real Eval Breakdown + Pin Action -->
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
									class={item.mode === 'deterministic-sql' || item.mode === 'local-llm-sql'
										? 'bg-primary-tint text-on-primary-tint'
										: 'bg-surface-container-low text-on-surface-variant'}
								>
									<Database class="size-3.5" aria-hidden="true" />
									{modeLabel(item.mode)}
								</Badge>
								<Badge
									class={item.evalReport.status === 'verified'
										? 'bg-success-container text-on-success-container'
										: item.evalReport.status === 'failed'
											? 'bg-error-container text-on-error-container'
											: 'bg-warning-container text-on-warning-container'}
								>
									{#if item.evalReport.status === 'verified'}
										<CheckCircle2 class="size-3.5" />
									{:else}
										<TriangleAlert class="size-3.5" />
									{/if}
									{evalBadgeText(item.evalReport.status, item.evalReport.passedCount, item.evalReport.totalCount)}
								</Badge>
							</div>
							{#if !item.blocked}
								<Button
									type="button"
									size="sm"
									variant={item.pinned ? 'default' : 'outline'}
									class="rounded-sm"
									onclick={() => agentHistoryStore.togglePin(item.id)}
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
							{#if item.evalReport.checks.length > 0}
								<button
									type="button"
									onclick={() => agentHistoryStore.toggleEval(item.id)}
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
							{/if}

							<button
								type="button"
								onclick={() => agentHistoryStore.toggleSql(item.id)}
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

						{#if item.evalOpen && item.evalReport.checks.length > 0}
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
							<div class="space-y-gutter-sm">
								<pre class="tabular-mono overflow-x-auto whitespace-pre-wrap rounded-sm border border-outline-variant bg-surface-container-low p-gutter-md text-mono-sm leading-relaxed text-on-surface">{item.sqlPreview}</pre>
								{#if item.sqlColumns && item.sqlColumns.length > 0 && item.sqlRows && item.sqlRows.length > 0}
									<div class="overflow-x-auto rounded-sm border border-outline-variant">
										<table class="w-full border-collapse text-left text-body-sm">
											<thead class="bg-surface-container-low">
												<tr>
													{#each item.sqlColumns as col (col)}
														<th class="border-b border-outline-variant px-gutter-sm py-1.5 text-label-sm font-semibold text-on-surface-variant">
															{col}
														</th>
													{/each}
												</tr>
											</thead>
											<tbody class="divide-y divide-outline-variant">
												{#each item.sqlRows as row, rIdx (`${item.id}-r-${rIdx}`)}
													<tr>
														{#each row as cell, cIdx (`${item.id}-r-${rIdx}-c-${cIdx}`)}
															<td class="tabular-mono px-gutter-sm py-1 text-mono-sm text-on-surface">
																{cell === null ? '—' : String(cell)}
															</td>
														{/each}
													</tr>
												{/each}
											</tbody>
										</table>
									</div>
									{#if item.sqlTruncated}
										<p class="text-label-sm text-on-surface-variant">Showing first 100 rows (truncated).</p>
									{/if}
								{/if}
							</div>
						{/if}
					</article>
				{/each}
			{/if}
		</section>
	</div>
