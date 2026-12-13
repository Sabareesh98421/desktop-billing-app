<script lang="ts">
	import { onMount } from 'svelte';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import LayoutGrid from '@lucide/svelte/icons/layout-grid';
	import Pin from '@lucide/svelte/icons/pin';
	import Play from '@lucide/svelte/icons/play';
	import ShieldCheck from '@lucide/svelte/icons/shield-check';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import AppShell from '$lib/components/app-shell.svelte';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import type { Invoice, Product } from '$lib/domain';
	import { listInvoices } from '$lib/features/billing';
	import { formatMinorUnits, getStockStatus, listProducts } from '$lib/features/inventory';
	import { loadGeneralPreferences } from '$lib/features/settings';

	interface AgentResponse {
		id: string;
		prompt: string;
		summary: string;
		sqlPreview: string;
		sqlOpen: boolean;
		pinned: boolean;
	}

	let lang = $state<'ta' | 'en'>('en');

	let quickPrompts = $derived(
		lang === 'ta'
			? ['நிலுவை தொகை (Tamil)', 'இன்றைய விற்பனை (Tamil)', 'குறைந்த இருப்பு பொருட்கள்']
			: ['Low Stock SKUs', "Today's total sales", 'Recent posted invoices']
	);

	let products = $state<Product[]>([]);
	let invoices = $state<Invoice[]>([]);
	let query = $state('');
	let history = $state<AgentResponse[]>([]);
	let offlineNotice = $state(false);
	let aiEnabled = $state(false);

	onMount(() => {
		aiEnabled = loadGeneralPreferences().aiEnabled;
		void loadData();
	});

	async function loadData() {
		const [pRes, iRes] = await Promise.all([listProducts(), listInvoices()]);
		if (!pRes.ok || !iRes.ok) {
			offlineNotice = true;
			return;
		}
		products = pRes.data;
		invoices = iRes.data;
	}

	function runPrompt(raw: string) {
		const q = raw.trim();
		if (!q) return;
		const low = q.toLowerCase();

		let summary = '';
		let sqlPreview = '';

		if (low.includes('low') || low.includes('out') || q.includes('இருப்பு')) {
			const attention = products.filter((p) => getStockStatus(p) !== 'OK');
			summary =
				attention.length === 0
					? `All ${products.length} products are above their re-stock alert level.`
					: `${attention.length} item(s) need restocking: ${attention
							.slice(0, 5)
							.map((p) => `${p.name} (${p.stockOnHand})`)
							.join(', ')}.`;
			sqlPreview =
				'SELECT sku, name, stock_on_hand, reorder_level FROM products_stock_view WHERE stock_on_hand <= reorder_level LIMIT 200;';
		} else if (low.includes('sale') || low.includes('today') || q.includes('விற்பனை')) {
			const today = new Date().toISOString().slice(0, 10);
			const total = invoices
				.filter((i) => i.createdAt.startsWith(today))
				.reduce((acc, i) => acc + i.grandTotalMinor, 0);
			summary = `Today's net sales: ₹${formatMinorUnits(total)} across ${invoices.filter((i) => i.createdAt.startsWith(today)).length} entries.`;
			sqlPreview =
				"SELECT COALESCE(SUM(grand_total_minor), 0) AS today_sales_minor FROM invoices WHERE substr(created_at, 1, 10) = date('now');";
		} else {
			const posted = invoices.filter((i) => i.status === 'posted' && !i.reversalOfId);
			summary = `Found ${posted.length} posted invoice(s) and ${products.length} catalog item(s) in local storage.`;
			sqlPreview =
				'SELECT id, party_id, grand_total_minor, status, created_at FROM invoices ORDER BY rowid DESC LIMIT 20;';
		}

		history = [
			{
				id: `q-${Date.now()}`,
				prompt: q,
				summary,
				sqlPreview,
				sqlOpen: false,
				pinned: false
			},
			...history
		];
		query = '';
	}

	function toggleSql(id: string) {
		history = history.map((h) => (h.id === id ? { ...h, sqlOpen: !h.sqlOpen } : h));
	}

	function togglePin(id: string) {
		history = history.map((h) => (h.id === id ? { ...h, pinned: !h.pinned } : h));
	}
</script>

<svelte:head>
	<title>Agent · Tamil & SQL · Desktop Billing</title>
</svelte:head>

<AppShell title="Numbers Agent" subtitle="Tamil & read-only SQL query assistant" currentPath="/agent">
	<div class="max-w-4xl space-y-gutter-lg">
		<div class="flex flex-wrap items-center justify-between gap-gutter-sm">
			<div>
				<h1 class="font-heading text-headline-lg font-bold text-on-surface">
					Agent & Custom Dashboards
				</h1>
				<p class="mt-gutter-xs text-body-sm text-on-surface-variant">
					Ask questions in Tamil or English, inspect read-only SQL, and pin results to your dashboard.
				</p>
			</div>
			<div class="flex flex-wrap items-center gap-gutter-sm">
				<div class="inline-flex rounded-sm border border-outline-variant bg-surface p-0.5" role="group" aria-label="Agent language">
					<Button type="button" size="sm" variant={lang === 'ta' ? 'default' : 'ghost'} class="h-8 rounded-sm px-gutter-sm" onclick={() => (lang = 'ta')}>
						தமிழ்
					</Button>
					<Button type="button" size="sm" variant={lang === 'en' ? 'default' : 'ghost'} class="h-8 rounded-sm px-gutter-sm" onclick={() => (lang = 'en')}>
						EN
					</Button>
				</div>
				<Badge class="bg-success-container text-on-success-container">
					<ShieldCheck class="mr-gutter-xs size-3.5" /> Read-Only Sandbox
				</Badge>
			</div>
		</div>

		{#if !aiEnabled}
			<div class="flex flex-wrap items-center justify-between gap-gutter-sm rounded-card border border-warning bg-warning-container p-gutter-md text-body-sm text-on-warning-container" role="status">
				<span>Local AI Assistant is currently disabled to save RAM. You can enable it anytime in Settings → General.</span>
				<Button href="/settings" size="sm" variant="outline" class="rounded-sm bg-surface">
					Open Settings → General
				</Button>
			</div>
		{/if}

		{#if offlineNotice}
			<div class="rounded-card border border-warning bg-warning-container p-gutter-md text-body-sm text-on-warning-container" role="status">
				Preview mode: open the desktop app to query your live SQLite billing database.
			</div>
		{/if}

		<!-- Prompt bar + chips -->
		<section class="space-y-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg">
			<form
				class="flex flex-col gap-gutter-sm sm:flex-row"
				onsubmit={(e) => {
					e.preventDefault();
					runPrompt(query);
				}}
			>
				<Input
					id="agent-main-query"
					name="agentMainQuery"
					aria-label="Ask the billing agent"
					placeholder="e.g., Show low-stock items or இன்று மொத்த விற்பனை?"
					class="rounded-sm"
					bind:value={query}
				/>
				<Button type="submit" class="min-h-10 rounded-sm">
					<Play class="size-4" /> Run
				</Button>
			</form>

			<div class="flex flex-wrap gap-gutter-xs">
				{#each quickPrompts as chip (chip)}
					<Button type="button" size="sm" variant="outline" class="rounded-sm" onclick={() => runPrompt(chip)}>
						<Sparkles class="size-3.5 text-primary" /> {chip}
					</Button>
				{/each}
			</div>
		</section>

		<!-- Results -->
		<div class="space-y-gutter-md">
			{#if history.length === 0}
				<div class="rounded-card border border-outline-variant bg-surface p-gutter-xl text-center text-body-sm text-on-surface-variant">
					Pick a quick prompt above or type a question in Tamil or English to run a read-only check.
				</div>
			{:else}
				{#each history as item (item.id)}
					<article class="space-y-gutter-sm rounded-card border border-outline-variant bg-surface p-gutter-lg">
						<div class="flex flex-wrap items-center justify-between gap-gutter-sm">
							<p class="text-label-lg font-semibold text-primary">{item.prompt}</p>
							<Button type="button" size="sm" variant={item.pinned ? 'default' : 'outline'} class="rounded-sm" onclick={() => togglePin(item.id)}>
								<Pin class="size-3.5" /> {item.pinned ? 'Pinned to Dashboard' : 'Pin Result to Dashboard'}
							</Button>
						</div>
						<p class="text-body-md text-on-surface">{item.summary}</p>
						<div>
							<button
								type="button"
								class="inline-flex cursor-pointer items-center gap-gutter-xs text-label-sm font-semibold text-on-surface-variant hover:text-on-surface"
								aria-expanded={item.sqlOpen}
								onclick={() => toggleSql(item.id)}
							>
								{#if item.sqlOpen}<ChevronDown class="size-3.5" />{:else}<ChevronRight class="size-3.5" />{/if}
								Generated SQL
							</button>
							{#if item.sqlOpen}
								<pre class="tabular-mono mt-gutter-xs overflow-x-auto rounded-sm border border-outline-variant bg-surface-container-low p-gutter-sm text-mono-sm text-on-surface-variant">{item.sqlPreview}</pre>
							{/if}
						</div>
					</article>
				{/each}
			{/if}
		</div>

		{#if history.some((h) => h.pinned)}
			<section class="rounded-card border border-primary/30 bg-primary-tint p-gutter-md flex items-center justify-between gap-gutter-sm">
				<span class="flex items-center gap-gutter-xs text-label-lg font-semibold text-on-primary-tint">
					<LayoutGrid class="size-4" /> {history.filter((h) => h.pinned).length} card(s) pinned for Custom Dashboard
				</span>
				<Button href="/dashboard" size="sm" class="rounded-sm">View Dashboard</Button>
			</section>
		{/if}
	</div>
</AppShell>
