<script lang="ts">
	import { onMount } from 'svelte';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import CheckCircle2 from '@lucide/svelte/icons/check-circle-2';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import FileUp from '@lucide/svelte/icons/file-up';
	import Plus from '@lucide/svelte/icons/plus';
	import ShieldCheck from '@lucide/svelte/icons/shield-check';
	import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import X from '@lucide/svelte/icons/x';
	import MetricCharts from '$lib/components/metric-charts.svelte';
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
	import type { Invoice, Product } from '$lib/domain';
	import {
		buildBaselineDashboardBrief,
		buildDashboardGrounding,
		buildDashboardPrompt,
		evaluateDashboardInsight,
		type DashboardEvaluatedBrief
	} from '$lib/features/agent/dashboard-eval';
	import { listInvoices } from '$lib/features/billing';
	import { formatMinorUnits, getStockStatus, listProducts } from '$lib/features/inventory';
	import { computeReportsAnalytics } from '$lib/features/reports/analytics';
	import {
		checkLocalAiEnvironment,
		generateLocalAiInsight,
		isEmbeddingModel,
		loadGeneralPreferences,
		pullLocalAiModel,
		resolveActiveLocalModel
	} from '$lib/features/settings';
	import { getAppLanguage, tr } from '$lib/i18n/state.svelte';
	import { agentHistoryStore } from '$lib/state/agent-history.svelte';
	import { loadPageState, savePageState } from '$lib/state/persist';

	interface CustomDashboardView {
		id: string;
		name: string;
		showKpis: boolean;
		showCharts: boolean;
		showActivity: boolean;
		showPinnedAgent: boolean;
	}

	let products = $state<Product[]>([]);
	let invoices = $state<Invoice[]>([]);
	let loading = $state(true);
	let offlineNotice = $state(false);
	let expandedId = $state<string | null>(null);
	let stateHydrated = $state(false);
	let customDashboards = $state<CustomDashboardView[]>([]);
	let activeDashId = $state<string>('default');
	let pinnedAgentWidgets = $derived(agentHistoryStore.pinned);

	let aiEnabled = $state(false);
	let lastPreferredModel = $state('');
	let installedModels = $state<string[]>([]);
	let activeModel = $state('');
	let aiQuestion = $state('');
	let aiRunning = $state(false);
	let aiPulling = $state(false);
	let aiNeedsDownload = $state(false);
	let aiStatusNote = $state('');
	let aiEvalOpen = $state(false);
	let aiBrief = $state<DashboardEvaluatedBrief | null>(null);

	let createModalOpen = $state(false);
	let newDashName = $state('');
	let newDashShowKpis = $state(true);
	let newDashShowCharts = $state(true);
	let newDashShowActivity = $state(true);
	let newDashShowPinnedAgent = $state(true);

	let activeCustomDash = $derived(
		activeDashId === 'default'
			? null
			: (customDashboards.find((d) => d.id === activeDashId) ?? null)
	);
	let showKpis = $derived(activeCustomDash ? activeCustomDash.showKpis : true);
	let showCharts = $derived(activeCustomDash ? activeCustomDash.showCharts : true);
	let showActivity = $derived(activeCustomDash ? activeCustomDash.showActivity : true);
	let showPinnedAgent = $derived(activeCustomDash ? activeCustomDash.showPinnedAgent : pinnedAgentWidgets.length > 0);
	let pageHeading = $derived(activeCustomDash ? activeCustomDash.name : tr('dashboard.title'));
	let lang = $derived(getAppLanguage());
	let analytics = $derived(computeReportsAnalytics(products, invoices));
	let dashboardGrounding = $derived(buildDashboardGrounding(products, invoices));
	let activeAiBrief = $derived(
		aiBrief ?? buildBaselineDashboardBrief(dashboardGrounding, lang)
	);

	// Live 7-day sales sparkline points computed from netInvoices
	let sevenDaySpark = $derived.by(() => {
		const now = new Date();
		const buckets = Array.from({ length: 7 }, (_, i) => {
			const day = new Date(now);
			day.setDate(now.getDate() - (6 - i));
			return netInvoices
				.filter((inv) => isSameLocalDay(inv.createdAt, day))
				.reduce((s, inv) => s + inv.grandTotalMinor, 0);
		});
		const maxVal = Math.max(1, ...buckets);
		const points = buckets
			.map((v, i) => {
				const x = Math.round(4 + (i * 132) / 6);
				const y = Math.round(32 - (v / maxVal) * 26);
				return `${x},${y}`;
			})
			.join(' ');
		const total7d = buckets.reduce((a, b) => a + b, 0);
		return { points, total7d };
	});

	const todayLabel = new Intl.DateTimeFormat('en-IN', {
		weekday: 'long',
		day: 'numeric',
		month: 'short',
		year: 'numeric'
	}).format(new Date());

	let activeProducts = $derived(products.filter((p) => !p.deletedAt));
	let activeInvoices = $derived(invoices.filter((inv) => !inv.deletedAt));

	let reversedInvoiceIds = $derived(
		new Set(activeInvoices.map((i) => i.reversalOfId).filter((id): id is string => Boolean(id)))
	);

	function isSameLocalDay(iso: string, ref: Date): boolean {
		const d = new Date(iso);
		if (Number.isNaN(d.getTime())) return false;
		return (
			d.getFullYear() === ref.getFullYear() &&
			d.getMonth() === ref.getMonth() &&
			d.getDate() === ref.getDate()
		);
	}

	let netInvoices = $derived(
		activeInvoices.filter(
			(inv) => inv.status === 'posted' && !inv.reversalOfId && !reversedInvoiceIds.has(inv.id)
		)
	);

	let todaysSalesMinor = $derived.by(() => {
		const now = new Date();
		return netInvoices
			.filter((inv) => isSameLocalDay(inv.createdAt, now))
			.reduce((sum, inv) => sum + inv.grandTotalMinor, 0);
	});

	let activeInvoiceCount = $derived(netInvoices.length);
	let lowStockCount = $derived(activeProducts.filter((p) => getStockStatus(p) === 'Low').length);
	let outOfStockCount = $derived(activeProducts.filter((p) => getStockStatus(p) === 'Out').length);

	let postedTotalMinor = $derived(
		netInvoices.reduce((sum, inv) => sum + inv.grandTotalMinor, 0)
	);

	$effect(() => {
		if (!stateHydrated) return;
		savePageState('dashboard', { expandedId, activeDashId, customDashboards });
	});

	async function discoverLocalModels() {
		const prefs = loadGeneralPreferences();
		const envRes = await checkLocalAiEnvironment();
		if (!envRes.ok) {
			installedModels = [];
			activeModel = '';
			aiStatusNote = 'Desktop Ollama runtime unavailable in preview mode. Showing baseline summary.';
			return;
		}
		const env = envRes.data;
		const usable = env.installedModels.filter((m) => !isEmbeddingModel(m));
		installedModels = usable;
		lastPreferredModel = prefs.aiModel;
		const picked = resolveActiveLocalModel(prefs.aiModel, usable);
		activeModel = picked ?? '';
		if (env.status === 'ollama_stopped') {
			aiStatusNote = 'Ollama is stopped — start Ollama to use local AI.';
		} else if (env.status === 'ollama_not_installed') {
			aiStatusNote = 'Install Ollama from https://ollama.com/download to enable local AI.';
		} else if (usable.length === 0) {
			aiStatusNote = 'No local model installed in Ollama yet.';
		} else {
			aiStatusNote = '';
		}
	}

	function syncAiPrefs() {
		const prefs = loadGeneralPreferences();
		const nextEnabled = prefs.aiEnabled;
		const turnedOn = nextEnabled && !aiEnabled;
		aiEnabled = nextEnabled;
		if (turnedOn) {
			void discoverLocalModels();
		} else if (nextEnabled && prefs.aiModel !== lastPreferredModel) {
			lastPreferredModel = prefs.aiModel;
			if (installedModels.length > 0) {
				activeModel = resolveActiveLocalModel(prefs.aiModel, installedModels) ?? '';
			}
		}
	}

	onMount(() => {
		const saved = loadPageState<{
			expandedId: string | null;
			activeDashId: string;
			customDashboards: CustomDashboardView[];
		}>('dashboard', {
			expandedId: null,
			activeDashId: 'default',
			customDashboards: []
		});
		expandedId = saved.expandedId;
		customDashboards = Array.isArray(saved.customDashboards) ? saved.customDashboards : [];
		activeDashId =
			saved.activeDashId === 'default' ||
			customDashboards.some((d) => d.id === saved.activeDashId)
				? saved.activeDashId
				: 'default';

		agentHistoryStore.hydrate();
		aiEnabled = loadGeneralPreferences().aiEnabled;
		if (aiEnabled) void discoverLocalModels();

		stateHydrated = true;
		void load();
		window.addEventListener('desktop-billing:prefs-changed', syncAiPrefs);
		window.addEventListener('storage', syncAiPrefs);
		return () => {
			window.removeEventListener('desktop-billing:prefs-changed', syncAiPrefs);
			window.removeEventListener('storage', syncAiPrefs);
		};
	});

	async function runDashboardAiBrief(event?: SubmitEvent) {
		event?.preventDefault();
		if (aiRunning) return;
		const grounding = buildDashboardGrounding(products, invoices);
		if (!activeModel) {
			aiStatusNote = aiStatusNote || 'No local completion model installed in Ollama.';
			aiBrief = buildBaselineDashboardBrief(grounding, lang);
			return;
		}
		aiRunning = true;
		aiNeedsDownload = false;
		aiStatusNote = '';

		const prompt = buildDashboardPrompt(grounding, aiQuestion, lang);
		const res = await generateLocalAiInsight(activeModel, prompt);
		aiRunning = false;

		if (!res.ok) {
			aiStatusNote = 'Desktop Ollama runtime unavailable in preview mode. Showing baseline summary.';
			aiBrief = buildBaselineDashboardBrief(grounding, lang);
			return;
		}

		aiStatusNote = res.data.note;
		if (res.data.status === 'model_missing') {
			aiNeedsDownload = true;
			aiBrief = buildBaselineDashboardBrief(grounding, lang);
			return;
		}

		if (res.data.status !== 'ok' || !res.data.response.trim()) {
			aiBrief = buildBaselineDashboardBrief(grounding, lang);
			return;
		}

		aiBrief = evaluateDashboardInsight(
			res.data.response,
			grounding,
			activeModel,
			`Local AI (${activeModel})`,
			lang,
			aiQuestion
		);
		if (aiBrief.evalStatus === 'failed') {
			aiEvalOpen = true;
		}
	}

	async function downloadActiveModel() {
		if (aiPulling || !activeModel) return;
		aiPulling = true;
		aiStatusNote = `Downloading ${activeModel} via Ollama…`;
		const res = await pullLocalAiModel(activeModel);
		aiPulling = false;
		if (!res.ok) {
			aiStatusNote = res.error.message;
			return;
		}
		aiNeedsDownload = false;
		aiStatusNote = res.data;
		await discoverLocalModels();
		await runDashboardAiBrief();
	}

	function createDashboardView(event: SubmitEvent) {
		event.preventDefault();
		const name = newDashName.trim() || 'Custom Dashboard';
		const view: CustomDashboardView = {
			id: crypto.randomUUID(),
			name,
			showKpis: newDashShowKpis,
			showCharts: newDashShowCharts,
			showActivity: newDashShowActivity,
			showPinnedAgent: newDashShowPinnedAgent
		};
		customDashboards = [...customDashboards, view];
		activeDashId = view.id;
		newDashName = '';
		createModalOpen = false;
	}

	function deleteCustomDashboard(id: string) {
		customDashboards = customDashboards.filter((d) => d.id !== id);
		if (activeDashId === id) activeDashId = 'default';
	}

	async function load() {
		loading = true;
		const [prodRes, invRes] = await Promise.all([listProducts(), listInvoices()]);
		loading = false;
		if (!prodRes.ok || !invRes.ok) {
			offlineNotice = true;
			return;
		}
		products = prodRes.data;
		invoices = invRes.data;
		const visible = invoices.filter((inv) => !inv.deletedAt);
		if (visible.length > 0 && !expandedId) expandedId = visible[0].id;
	}

	function toggleRow(id: string) {
		expandedId = expandedId === id ? null : id;
	}

	function formatDateTime(iso: string): string {
		const d = new Date(iso);
		if (Number.isNaN(d.getTime())) return iso;
		return new Intl.DateTimeFormat('en-IN', {
			day: 'numeric',
			month: 'short',
			hour: '2-digit',
			minute: '2-digit'
		}).format(d);
	}
</script>

<svelte:head>
	<title>{tr('dashboard.title')} · Desktop Billing</title>
</svelte:head>

	<div class="flex flex-col gap-gutter-lg">
		<!-- Page Header -->
		<div class="flex flex-wrap items-center justify-between gap-gutter-md">
			<div>
				<h1 class="font-heading text-headline-lg font-bold text-on-surface">{pageHeading}</h1>
				<p class="text-body-sm text-on-surface-variant">{tr('dashboard.workspace')} · {todayLabel}</p>
			</div>
			<div class="flex flex-wrap items-center gap-gutter-sm">
				<Button href="/inventory/import" variant="outline" size="sm" class="rounded-sm bg-surface">
					<FileUp class="size-4" /> {tr('inventory.importFile')}
				</Button>
				<Button
					type="button"
					size="sm"
					class="rounded-sm"
					onclick={() => (createModalOpen = true)}
				>
					<Plus class="size-4" />
					{lang === 'ta' ? 'புதிய முகப்பு' : 'New Dashboard'}
				</Button>
			</div>
		</div>

		<!-- Stitch Dashboard View Switcher -->
		<div class="flex items-center gap-gutter-xs overflow-x-auto border-b border-outline-variant pb-2">
			<button
				type="button"
				aria-pressed={activeDashId === 'default'}
				onclick={() => (activeDashId = 'default')}
				class="shrink-0 cursor-pointer rounded-sm px-gutter-md py-1 text-label-sm font-semibold transition-colors {activeDashId ===
				'default'
					? 'bg-primary-tint text-on-primary-tint'
					: 'border border-outline-variant bg-surface text-on-surface-variant hover:text-on-surface'}"
			>
				{lang === 'ta' ? 'முதன்மை முகப்பு' : 'Main Overview'}
			</button>
			{#each customDashboards as view (view.id)}
				<div
					class="inline-flex shrink-0 items-center overflow-hidden rounded-sm {activeDashId === view.id
						? 'bg-primary-tint text-on-primary-tint'
						: 'border border-outline-variant bg-surface text-on-surface-variant'}"
				>
					<button
						type="button"
						aria-pressed={activeDashId === view.id}
						onclick={() => (activeDashId = view.id)}
						class="cursor-pointer px-gutter-md py-1 text-label-sm font-semibold hover:text-on-surface"
					>
						{view.name}
					</button>
					<button
						type="button"
						aria-label={`Remove ${view.name}`}
						onclick={() => deleteCustomDashboard(view.id)}
						class="cursor-pointer px-1.5 py-1 opacity-75 hover:opacity-100"
					>
						<X class="size-3.5" aria-hidden="true" />
					</button>
				</div>
			{/each}
			<a
				href="/agent"
				class="ml-auto inline-flex shrink-0 items-center gap-1 text-label-sm font-semibold text-primary hover:underline"
			>
				<SlidersHorizontal class="size-3.5" aria-hidden="true" />
				<span>{lang === 'ta' ? 'தனிப்பயன் உருவாக்கி' : 'Custom Builder'}</span>
			</a>
		</div>

		{#if offlineNotice}
			<div
				class="rounded-card border border-warning bg-warning-container p-gutter-md text-body-sm text-on-warning-container"
				role="status"
			>
				{tr('common.previewMode')}
			</div>
		{/if}

		<!-- Stitch Asymmetric Summary Row: 3 / 3 / 6 of 12 cols -->
		{#if showKpis}
		<section aria-label="Business summary" class="grid grid-cols-1 items-stretch gap-gutter-md md:grid-cols-12">
			<!-- Narrow Card 1: Today's Sales (3 cols) -->
			<article
				class="cascade-1 flex h-full flex-col justify-between gap-gutter-sm rounded-card border border-outline-variant bg-surface p-gutter-lg md:col-span-3"
			>
				<header class="flex items-center justify-between gap-gutter-xs">
					<h2 class="text-label-lg font-semibold text-on-surface-variant">{tr('dashboard.todaysSales')}</h2>
					<span
						class="tabular-mono rounded-sm bg-success-container px-1.5 py-0.5 text-mono-sm text-on-success-container"
					>
						{activeInvoiceCount} {tr('dashboard.bills')}
					</span>
				</header>
				<div>
					<p class="tabular-mono text-mono-lg font-semibold text-on-surface">
						₹{formatMinorUnits(todaysSalesMinor)}
					</p>
					<p class="mt-1 text-body-sm text-on-surface-variant">
						{tr('dashboard.totalPosted')}: ₹{formatMinorUnits(postedTotalMinor)}
					</p>
				</div>
			</article>

			<!-- Narrow Card 2: Low Stock (3 cols) -->
			<article
				class="cascade-2 flex h-full flex-col justify-between gap-gutter-sm rounded-card border border-outline-variant bg-surface p-gutter-lg md:col-span-3"
			>
				<header class="flex items-center justify-between gap-gutter-xs">
					<h2 class="text-label-lg font-semibold text-on-surface-variant">{tr('dashboard.lowStock')}</h2>
					<span
						class="tabular-mono rounded-sm px-1.5 py-0.5 text-mono-sm {outOfStockCount > 0
							? 'bg-error-container text-on-error-container'
							: 'bg-warning-container text-on-warning-container'}"
					>
						{outOfStockCount} {tr('common.out')}
					</span>
				</header>
				<div>
					<p
						class="tabular-mono text-mono-lg font-semibold {lowStockCount + outOfStockCount > 0
							? 'text-warning'
							: 'text-success'}"
					>
						{lowStockCount + outOfStockCount} SKUs
					</p>
					<a
						href="/"
						class="mt-1 inline-flex items-center gap-1 text-body-sm text-primary hover:underline"
					>
						{tr('dashboard.reviewReorder')}
						<ArrowRight class="size-3.5" aria-hidden="true" />
					</a>
				</div>
			</article>

			<!-- Wide Card 3: Debtors & Credit Overview (6 cols) -->
			<article
				class="cascade-3 flex h-full flex-col justify-between gap-gutter-sm rounded-card border border-outline-variant bg-surface p-gutter-lg md:col-span-6"
			>
				<header class="flex items-center justify-between gap-gutter-sm">
					<h2 class="text-label-lg font-semibold text-on-surface-variant">{tr('dashboard.debtorsCredit')}</h2>
					<a href="/debtors" class="text-label-lg font-semibold text-primary hover:underline">
						{tr('dashboard.openDebtors')}
					</a>
				</header>
				<div class="flex flex-wrap items-end justify-between gap-gutter-md">
					<div>
						<p class="tabular-mono text-mono-lg font-semibold text-on-surface">
							{reversedInvoiceIds.size} {tr('dashboard.reversed')} · {activeInvoiceCount} {tr('dashboard.bills')}
						</p>
						<p class="mt-1 text-body-sm text-on-surface-variant">
							{tr('dashboard.debtorsNote')}
						</p>
					</div>
					<!-- Stitch Compact 7-Day Live Trend Sparkline -->
					<div class="flex items-center gap-gutter-sm">
						<svg
							width="140"
							height="36"
							viewBox="0 0 140 36"
							fill="none"
							aria-label="7-day net sales trend"
						>
							<polyline
								points={sevenDaySpark.points}
								stroke="var(--color-primary)"
								stroke-width="2"
								fill="none"
								stroke-linecap="round"
								stroke-linejoin="round"
							/>
						</svg>
						<span class="tabular-mono text-mono-sm font-semibold text-primary">
							₹{formatMinorUnits(sevenDaySpark.total7d)} (7d)
						</span>
					</div>
				</div>
			</article>
		</section>
		{/if}

		<!-- Model-Agnostic Local AI Brief + Metric-Bound Eval (hidden when prefs.aiEnabled is off) -->
		{#if aiEnabled}
		<section
			aria-label="Local AI Dashboard Brief with Eval"
			class="space-y-gutter-sm rounded-card border border-primary/25 bg-surface p-gutter-lg"
		>
			<div class="flex flex-wrap items-center justify-between gap-gutter-sm">
				<div class="flex flex-wrap items-center gap-gutter-xs">
					<Sparkles class="size-4 text-primary" aria-hidden="true" />
					<h2 class="font-heading text-headline-md font-semibold text-on-surface">
						{lang === 'ta' ? 'உள்ளூர் AI முகப்பு சுருக்கம்' : 'Dashboard AI Brief'}
					</h2>
					<Badge class="bg-primary-tint text-on-primary-tint">
						{activeAiBrief.engineLabel}
					</Badge>
					{#if activeAiBrief.evalStatus === 'verified'}
						<Badge class="bg-success-container text-on-success-container">
							<CheckCircle2 class="size-3.5" aria-hidden="true" />
							Verified {activeAiBrief.evalReport.passedCount}/{activeAiBrief.evalReport.totalCount}
						</Badge>
					{:else if activeAiBrief.evalStatus === 'failed'}
						<Badge class="bg-error-container text-on-error-container">
							<TriangleAlert class="size-3.5" aria-hidden="true" />
							Eval Failed {activeAiBrief.evalReport.passedCount}/{activeAiBrief.evalReport.totalCount}
						</Badge>
					{:else if activeAiBrief.engineLabel !== 'Baseline Summary (AI Offline)'}
						<Badge class="bg-surface-container-low text-on-surface-variant">
							Baseline Summary (AI Offline)
						</Badge>
					{/if}
				</div>
				<div class="flex flex-wrap items-center gap-gutter-xs">
					<select
						aria-label="Select installed local Ollama model"
						bind:value={activeModel}
						disabled={installedModels.length === 0}
						class="h-8 rounded-sm border border-outline-variant bg-surface px-2 text-label-sm text-on-surface"
					>
						{#if installedModels.length === 0}
							<option value="">No local model installed</option>
						{:else}
							{#each installedModels as tag (tag)}
								<option value={tag}>{tag}</option>
							{/each}
						{/if}
					</select>
					{#if aiNeedsDownload && activeModel}
						<Button
							type="button"
							size="sm"
							variant="outline"
							class="h-8 rounded-sm"
							disabled={aiPulling}
							onclick={downloadActiveModel}
						>
							{aiPulling ? 'Downloading…' : `Pull ${activeModel}`}
						</Button>
					{/if}
					<Button
						type="button"
						size="sm"
						class="h-8 rounded-sm"
						disabled={aiRunning || !activeModel}
						onclick={() => void runDashboardAiBrief()}
					>
						{aiRunning ? 'Running…' : 'Run AI Brief'}
					</Button>
				</div>
			</div>

			<p class="text-body-md text-on-surface">{activeAiBrief.summary}</p>

			{#if activeAiBrief.evalStatus === 'failed'}
				<div class="rounded-sm border border-warning bg-warning-container px-gutter-sm py-1.5 text-body-sm text-on-warning-container" role="status">
					Eval guard caught an unverified or mismatched metric from {activeAiBrief.modelTag} and displayed the offline baseline above instead.
				</div>
			{/if}

			{#if aiStatusNote}
				<p class="text-body-sm text-on-surface-variant">{aiStatusNote}</p>
			{/if}

			<form class="flex flex-wrap items-center gap-gutter-xs pt-1" onsubmit={runDashboardAiBrief}>
				<Input
					aria-label="Ask local AI about this dashboard"
					placeholder="Ask about today's sales, restocking, or bills…"
					class="h-8 max-w-md rounded-sm text-body-sm"
					bind:value={aiQuestion}
				/>
				<Button type="submit" size="sm" variant="outline" class="h-8 rounded-sm" disabled={aiRunning || !activeModel}>
					Ask &amp; Verify
				</Button>
				{#if activeAiBrief.evalReport.checks.length > 0}
					<button
						type="button"
						aria-expanded={aiEvalOpen}
						onclick={() => (aiEvalOpen = !aiEvalOpen)}
						class="ml-auto inline-flex cursor-pointer items-center gap-1 text-label-sm font-semibold text-primary hover:underline"
					>
						<ShieldCheck class="size-3.5" aria-hidden="true" />
						<span>{aiEvalOpen ? 'Hide Eval Checks' : `Inspect Eval (${activeAiBrief.evalReport.passedCount}/${activeAiBrief.evalReport.totalCount})`}</span>
					</button>
				{/if}
			</form>

			{#if aiEvalOpen && activeAiBrief.evalReport.checks.length > 0}
				<ul class="grid gap-gutter-xs border-t border-outline-variant pt-gutter-sm sm:grid-cols-2">
					{#each activeAiBrief.evalReport.checks as chk (chk.id)}
						<li class="flex items-start gap-2 rounded-sm border border-outline-variant bg-surface-container-low p-2 text-body-sm">
							{#if chk.passed}
								<CheckCircle2 class="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
							{:else}
								<TriangleAlert class="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
							{/if}
							<div>
								<div class="font-semibold text-on-surface">{chk.label}</div>
								<div class="text-on-surface-variant">{chk.detail}</div>
							</div>
						</li>
					{/each}
				</ul>
			{/if}
		</section>
		{/if}

		<!-- Live Metric & Bar Charts (7-Day Sales Trend + Top SKUs Stock Value) -->
		{#if showCharts}
			<MetricCharts {analytics} showReportsLink={true} />
		{/if}

		{#if showPinnedAgent && pinnedAgentWidgets.length > 0}
			<section class="space-y-gutter-sm">
				<div class="flex items-center justify-between gap-gutter-sm">
					<h2 class="font-heading text-headline-md font-semibold text-on-surface">
						{tr('agent.pinnedTitle')} ({pinnedAgentWidgets.length})
					</h2>
					<a href="/agent" class="text-label-sm font-semibold text-primary hover:underline">
						{lang === 'ta' ? 'உதவியாளர் திற →' : 'Manage in Agent →'}
					</a>
				</div>
				<div class="grid gap-gutter-md sm:grid-cols-2 lg:grid-cols-3">
					{#each pinnedAgentWidgets as w (w.id)}
						<article class="space-y-gutter-xs rounded-card border border-primary/30 bg-surface p-gutter-md">
							<p class="text-label-lg font-semibold text-primary">{w.prompt}</p>
							<p class="text-body-sm text-on-surface">{w.summary}</p>
						</article>
					{/each}
				</div>
			</section>
		{/if}

		<!-- Stitch Recent Activity Table with Single-Row Expandable Details -->
		{#if showActivity}
		<section
			aria-label="Recent business activity"
			class="overflow-hidden rounded-card border border-outline-variant bg-surface"
		>
			<div
				class="flex flex-wrap items-center justify-between gap-gutter-md border-b border-outline-variant px-gutter-lg py-gutter-md"
			>
				<div>
					<h2 class="font-heading text-headline-md font-semibold text-on-surface">{tr('dashboard.recentActivity')}</h2>
					<p class="text-body-sm text-on-surface-variant">
						{tr('dashboard.recentSubtitle')}
					</p>
				</div>
				<span class="tabular-mono text-mono-sm text-on-surface-variant">
					{Math.min(activeInvoices.length, 8)} / {activeInvoices.length}
				</span>
			</div>

			<div class="overflow-x-auto">
				<table class="w-full border-collapse text-left">
					<thead class="border-b border-outline-variant bg-surface-container-low">
						<tr>
							<th scope="col" class="w-10 px-gutter-sm py-gutter-sm"><span class="sr-only">Expand</span></th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">{tr('dashboard.time')}</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">{tr('dashboard.type')}</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">{tr('dashboard.party')}</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">{tr('dashboard.amount')}</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">{tr('common.status')}</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-outline-variant">
						{#if loading}
							<tr>
								<td colspan={6} class="px-gutter-lg py-gutter-lg text-center text-body-sm text-on-surface-variant">
									{tr('dashboard.loadingActivity')}
								</td>
							</tr>
						{:else if activeInvoices.length === 0}
							<tr>
								<td colspan={6} class="px-gutter-lg py-gutter-xl text-center text-body-sm text-on-surface-variant">
									{tr('dashboard.noInvoices')}
								</td>
							</tr>
						{:else}
							{#each activeInvoices.slice(0, 8) as inv (inv.id)}
								{@const isOpen = expandedId === inv.id}
								{@const isReversedOriginal = reversedInvoiceIds.has(inv.id)}
								<tr
									class="transition-colors hover:bg-surface-container-low {isOpen
										? 'bg-surface-container-low'
										: ''}"
								>
									<td class="px-gutter-sm py-gutter-sm text-center">
										<button
											type="button"
											aria-expanded={isOpen}
											aria-label={`Toggle details for ${inv.partyName}`}
											onclick={() => toggleRow(inv.id)}
											class="inline-flex size-7 cursor-pointer items-center justify-center rounded-sm text-on-surface-variant hover:bg-surface-container hover:text-on-surface"
										>
											<ChevronRight
												class="size-4 transition-transform duration-150 {isOpen
													? 'rotate-90'
													: ''}"
												aria-hidden="true"
											/>
										</button>
									</td>
									<td class="tabular-mono px-gutter-md py-gutter-sm text-mono-sm text-on-surface-variant whitespace-nowrap">
										{formatDateTime(inv.createdAt)}
									</td>
									<td class="px-gutter-md py-gutter-sm text-body-sm text-on-surface whitespace-nowrap">
										{inv.reversalOfId ? tr('dashboard.reversal') : tr('dashboard.invoice')} ·
										<span class="tabular-mono text-mono-sm text-on-surface-variant">{inv.id.slice(0, 8).toUpperCase()}</span>
									</td>
									<td class="px-gutter-md py-gutter-sm text-body-md font-semibold text-on-surface">
										{inv.partyName}
									</td>
									<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-md font-semibold text-on-surface whitespace-nowrap">
										₹{formatMinorUnits(inv.grandTotalMinor)}
									</td>
									<td class="px-gutter-md py-gutter-sm">
										{#if isReversedOriginal}
											<Badge class="bg-warning-container text-on-warning-container">{tr('dashboard.reversed')}</Badge>
										{:else if inv.reversalOfId}
											<Badge class="bg-error-container text-on-error-container">{tr('dashboard.reversalEntry')}</Badge>
										{:else}
											<Badge class="bg-success-container text-on-success-container">{inv.status}</Badge>
										{/if}
									</td>
								</tr>
								{#if isOpen}
									<tr class="bg-surface-container-low">
										<td colspan={6} class="border-t border-outline-variant/60 px-gutter-xl py-gutter-md">
											<div class="flex flex-wrap items-center justify-between gap-gutter-md text-body-sm">
												<div class="flex flex-col gap-0.5">
													<span class="font-semibold text-on-surface">
														{tr('dashboard.invoice')} {inv.id.slice(0, 8).toUpperCase()} · {inv.partyName}
													</span>
													<span class="text-on-surface-variant">
														{formatDateTime(inv.createdAt)}
													</span>
												</div>
												<div class="tabular-mono flex flex-wrap items-center gap-gutter-md text-mono-sm text-on-surface-variant">
													<span>{tr('common.subtotal')}: ₹{formatMinorUnits(inv.subtotalMinor)}</span>
													<span>{tr('common.tax')}: ₹{formatMinorUnits(inv.taxTotalMinor)}</span>
													<a href="/billing" class="font-sans text-label-lg font-semibold text-primary hover:underline">
														{tr('dashboard.openInCounter')}
													</a>
												</div>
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
		{/if}
	</div>

	<!-- Stitch Create New Dashboard Modal -->
	<Dialog bind:open={createModalOpen}>
		<DialogContent class="sm:max-w-md">
			<DialogHeader>
				<DialogTitle>{lang === 'ta' ? 'புதிய முகப்பு உருவாக்கு' : 'Create New Dashboard'}</DialogTitle>
				<DialogDescription>
					{lang === 'ta'
						? 'உங்கள் பணியிடத்திற்கு தேவையான அளவீடுகளைத் தேர்ந்தெடுக்கவும்.'
						: 'Pick a name and choose which live widgets to show in this view.'}
				</DialogDescription>
			</DialogHeader>
			<form class="space-y-gutter-md" onsubmit={createDashboardView}>
				<div class="space-y-gutter-xs">
					<Label for="new-dash-name" class="text-label-sm font-semibold text-on-surface-variant uppercase">
						{lang === 'ta' ? 'முகப்பு பெயர்' : 'Dashboard Name'}
					</Label>
					<Input
						id="new-dash-name"
						required
						placeholder="e.g. Sales & GST Shift View"
						class="rounded-sm"
						bind:value={newDashName}
					/>
				</div>
				<div class="space-y-2">
					<p class="text-label-sm font-semibold text-on-surface-variant uppercase">
						{lang === 'ta' ? 'சேர்க்க வேண்டிய பகுதிகள்' : 'Widgets to Include'}
					</p>
					<label class="flex cursor-pointer items-center gap-2 text-body-sm text-on-surface">
						<input type="checkbox" bind:checked={newDashShowKpis} class="rounded-sm" />
						<span>{lang === 'ta' ? 'இன்றைய விற்பனை & குறைந்த இருப்பு' : "Today's Sales, Low Stock & 7-Day Trend"}</span>
					</label>
					<label class="flex cursor-pointer items-center gap-2 text-body-sm text-on-surface">
						<input type="checkbox" bind:checked={newDashShowCharts} class="rounded-sm" />
						<span>{lang === 'ta' ? '7 நாள் விற்பனை & சரக்கு வரைபடங்கள்' : '7-Day Sales & Top SKUs Charts'}</span>
					</label>
					<label class="flex cursor-pointer items-center gap-2 text-body-sm text-on-surface">
						<input type="checkbox" bind:checked={newDashShowActivity} class="rounded-sm" />
						<span>{tr('dashboard.recentActivity')}</span>
					</label>
					<label class="flex cursor-pointer items-center gap-2 text-body-sm text-on-surface">
						<input type="checkbox" bind:checked={newDashShowPinnedAgent} class="rounded-sm" />
						<span>{tr('agent.pinnedTitle')}</span>
					</label>
				</div>
				<div class="flex justify-end gap-gutter-sm pt-gutter-xs">
					<Button type="button" variant="outline" size="sm" class="rounded-sm" onclick={() => (createModalOpen = false)}>
						{tr('common.cancel')}
					</Button>
					<Button type="submit" size="sm" class="rounded-sm">
						{lang === 'ta' ? 'உருவாக்கு' : 'Create Dashboard'}
					</Button>
				</div>
			</form>
		</DialogContent>
	</Dialog>

