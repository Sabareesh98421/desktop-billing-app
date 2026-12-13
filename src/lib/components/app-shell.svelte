<script lang="ts">
	import type { Snippet } from 'svelte';
	import LayoutDashboard from '@lucide/svelte/icons/layout-dashboard';
	import ReceiptText from '@lucide/svelte/icons/receipt-text';
	import Package from '@lucide/svelte/icons/package';
	import Truck from '@lucide/svelte/icons/truck';
	import Users from '@lucide/svelte/icons/users';
	import ChartColumn from '@lucide/svelte/icons/chart-column';
	import Settings from '@lucide/svelte/icons/settings';
	import PanelLeftClose from '@lucide/svelte/icons/panel-left-close';
	import PanelLeftOpen from '@lucide/svelte/icons/panel-left-open';
	import Menu from '@lucide/svelte/icons/menu';
	import X from '@lucide/svelte/icons/x';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import Maximize2 from '@lucide/svelte/icons/maximize-2';
	import Minimize2 from '@lucide/svelte/icons/minimize-2';
	import { appConfig } from '$lib/config';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { navigationItems } from './navigation';

	let {
		children,
		title = 'Inventory',
		subtitle = 'Catalog and stock control',
		currentPath = '/'
	}: { children: Snippet; title?: string; subtitle?: string; currentPath?: string } = $props();
	let collapsed = $state(false);
	let mobileOpen = $state(false);
	let agentOpen = $state(false);
	let agentExpanded = $state(false);
	let agentQuery = $state('');
	let agentReply = $state('');

	function runQuickAgent(event: SubmitEvent) {
		event.preventDefault();
		const q = agentQuery.trim();
		if (!q) return;
		agentReply = `Read-only query queued: "${q}" (connect local SQLite read-only sandbox to execute Tamil & SQL reports).`;
	}

	const icons = {
		dashboard: LayoutDashboard,
		billing: ReceiptText,
		inventory: Package,
		creditors: Truck,
		debtors: Users,
		reports: ChartColumn,
		agent: Sparkles,
		settings: Settings
	};
</script>

<div class="min-h-dvh bg-background text-on-background">
	<header
		class="fixed inset-x-0 top-0 z-40 flex h-[var(--layout-topbar-height)] items-center border-b border-outline-variant bg-surface"
	>
		<div
			class="hidden h-full shrink-0 items-center gap-gutter-sm border-r border-outline-variant px-gutter-md lg:flex {collapsed
				? 'w-[var(--layout-sidebar-rail)] justify-center px-gutter-xs'
				: 'w-[var(--layout-sidebar-width)]'}"
		>
			<div
				class="flex size-8 shrink-0 items-center justify-center rounded-sm bg-primary text-on-primary"
				aria-hidden="true"
			>
				<Package class="size-4" />
			</div>
			{#if !collapsed}
				<span class="truncate font-heading text-title-md font-bold text-on-surface">
					{appConfig.app.name}
				</span>
			{/if}
		</div>

		<div class="flex min-w-0 flex-1 items-center gap-gutter-sm px-gutter-md">
			<Button
				variant="ghost"
				size="icon-sm"
				class="rounded-sm lg:hidden"
				aria-label="Open navigation"
				onclick={() => (mobileOpen = true)}
			>
				<Menu />
			</Button>
			<Button
				variant="ghost"
				size="icon-sm"
				class="hidden rounded-sm lg:inline-flex"
				aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
				title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
				onclick={() => (collapsed = !collapsed)}
			>
				{#if collapsed}<PanelLeftOpen />{:else}<PanelLeftClose />{/if}
			</Button>
			<div class="min-w-0">
				<p class="truncate font-heading text-title-md font-semibold text-on-surface">{title}</p>
				<p class="hidden text-label-sm text-on-surface-variant sm:block">{subtitle}</p>
			</div>
			<div class="ml-auto flex items-center gap-gutter-sm text-label-sm text-on-surface-variant">
				<span class="size-2 rounded-full bg-success" aria-hidden="true"></span>
				<span class="hidden sm:inline">Local workspace</span>
				<span class="sm:hidden">Local</span>
			</div>
		</div>
	</header>

	{#if mobileOpen}
		<button
			type="button"
			class="fixed inset-0 top-[var(--layout-topbar-height)] z-40 bg-inverse-surface/40 lg:hidden"
			aria-label="Close navigation"
			onclick={() => (mobileOpen = false)}
		></button>
	{/if}

	<aside
		class="fixed bottom-0 left-0 top-[var(--layout-topbar-height)] z-50 w-[var(--layout-sidebar-width)] flex-col border-r border-outline-variant bg-surface lg:z-30 lg:flex {mobileOpen
			? 'flex'
			: 'hidden'} {collapsed ? 'lg:w-[var(--layout-sidebar-rail)]' : ''}"
		aria-label="Primary navigation"
	>
		<div class="flex items-center justify-between border-b border-outline-variant p-gutter-sm lg:hidden">
			<span class="px-gutter-sm font-heading text-title-md font-bold">{appConfig.app.name}</span>
			<Button
				variant="ghost"
				size="icon-sm"
				class="rounded-sm"
				aria-label="Close navigation"
				onclick={() => (mobileOpen = false)}
			>
				<X />
			</Button>
		</div>

		<nav class="flex-1 space-y-gutter-xs overflow-y-auto p-gutter-sm" aria-label="Application">
			{#each navigationItems as item (item.id)}
				{@const Icon = icons[item.id]}
				{@const hasActiveChild = item.children?.some((c) => c.href === currentPath) ?? false}
				{@const isCurrent = currentPath === item.href || hasActiveChild}
				<div>
					<a
						href={item.href}
						aria-current={currentPath === item.href ? 'page' : undefined}
						title={item.label}
						class="flex h-10 items-center gap-gutter-sm rounded-sm px-gutter-sm text-label-lg {isCurrent
							? 'bg-primary-tint font-semibold text-on-primary-tint'
							: 'text-on-surface-variant transition-colors hover:bg-surface-container hover:text-on-surface'} {collapsed
							? 'lg:justify-center lg:px-gutter-xs'
							: ''}"
						onclick={() => (mobileOpen = false)}
					>
						<Icon class="size-4 shrink-0" aria-hidden="true" />
						<span class={collapsed ? 'lg:hidden' : ''}>{item.label}</span>
					</a>
					{#if item.children && !collapsed}
						<div class="mt-gutter-xs ml-gutter-lg space-y-gutter-xs border-l border-outline-variant pl-gutter-sm">
							{#each item.children as child (child.href)}
								{@const childActive = child.href === currentPath}
								<a
									href={child.href}
									aria-current={childActive ? 'page' : undefined}
									class="block rounded-sm px-gutter-sm py-1.5 text-label-sm transition-colors {childActive
										? 'bg-primary-tint font-semibold text-on-primary-tint'
										: 'text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface'}"
									onclick={() => (mobileOpen = false)}
								>
									{child.label}
								</a>
							{/each}
						</div>
					{/if}
				</div>
			{/each}
		</nav>

		<div class="border-t border-outline-variant p-gutter-sm text-label-sm text-on-surface-variant">
			<Button
				type="button"
				variant="ghost"
				size="sm"
				class="hidden w-full justify-start gap-gutter-sm rounded-sm lg:flex {collapsed ? 'justify-center px-0' : ''}"
				onclick={() => (collapsed = !collapsed)}
			>
				{#if collapsed}
					<PanelLeftOpen class="size-4" />
				{:else}
					<PanelLeftClose class="size-4" />
					<span>Collapse rail</span>
				{/if}
			</Button>
			<span class="px-gutter-sm lg:hidden">Offline workspace · SQLite</span>
		</div>
	</aside>

	<main
		class="min-h-dvh pt-[var(--layout-topbar-height)] {collapsed
			? 'lg:pl-[var(--layout-sidebar-rail)]'
			: 'lg:pl-[var(--layout-sidebar-width)]'}"
	>
		<div class="mx-auto max-w-[var(--layout-content-max)] p-page-margin">
			{@render children()}
		</div>
	</main>

	<!-- Quick Query Agent (Tamil & SQL) — Floating & Expanded View (hidden on /agent) -->
	{#if currentPath !== '/agent'}
		{#if !agentOpen}
			<button
				type="button"
				onclick={() => (agentOpen = true)}
				aria-label="Open Quick Query Agent"
				class="fixed right-gutter-lg bottom-gutter-lg z-40 inline-flex min-h-11 cursor-pointer items-center gap-gutter-sm rounded-full bg-primary px-gutter-md text-label-lg font-semibold text-on-primary shadow-sm hover:bg-primary-container"
			>
				<Sparkles class="size-4" />
				<span class="hidden sm:inline">Quick Query Agent</span>
			</button>
		{:else}
			<aside
				aria-label="Quick Query Agent"
				class="fixed z-50 flex flex-col rounded-card border border-outline-variant bg-surface shadow-sm {agentExpanded
					? 'inset-gutter-lg top-[calc(var(--layout-topbar-height)+var(--space-gutter-md))]'
					: 'right-gutter-lg bottom-gutter-lg w-[min(calc(100vw-2rem),24rem)]'}"
			>
				<header class="flex items-center justify-between gap-gutter-sm border-b border-outline-variant bg-surface-container-low px-gutter-md py-gutter-sm">
					<div class="flex items-center gap-gutter-xs">
						<Sparkles class="size-4 text-primary" />
						<span class="font-heading text-title-md font-semibold text-on-surface">
							Quick Query Agent (Tamil & SQL)
						</span>
					</div>
					<div class="flex items-center gap-gutter-xs">
						<Button href="/agent" size="sm" variant="ghost" class="h-7 rounded-sm text-label-sm">
							Full View
						</Button>
						<Button
							type="button"
							size="icon-sm"
							variant="ghost"
							aria-label={agentExpanded ? 'Collapse agent view' : 'Expand agent view'}
							onclick={() => (agentExpanded = !agentExpanded)}
						>
							{#if agentExpanded}<Minimize2 class="size-4" />{:else}<Maximize2 class="size-4" />{/if}
						</Button>
						<Button
							type="button"
							size="icon-sm"
							variant="ghost"
							aria-label="Close Quick Query Agent"
							onclick={() => {
								agentOpen = false;
								agentExpanded = false;
							}}
						>
							<X class="size-4" />
						</Button>
					</div>
				</header>
				<div class="flex-1 space-y-gutter-md overflow-y-auto p-gutter-md text-body-sm">
					<p class="text-on-surface-variant">
						Ask in English, Tamil, or read-only SQL (e.g., <span class="tabular-mono">"இன்று மொத்த விற்பனை?"</span> or <span class="tabular-mono">"low stock items"</span>).
					</p>
					{#if agentReply}
						<div class="rounded-sm border border-outline-variant bg-surface-container-low p-gutter-sm text-on-surface">
							{agentReply}
						</div>
					{/if}
				</div>
				<form class="flex gap-gutter-xs border-t border-outline-variant p-gutter-sm" onsubmit={runQuickAgent}>
					<Input
						id="quick-agent-input"
						name="agentQuery"
						aria-label="Ask Quick Query Agent"
						placeholder="Ask about sales, stock, or dues…"
						class="rounded-sm"
						bind:value={agentQuery}
					/>
					<Button type="submit" size="sm" class="min-h-10 rounded-sm">Ask</Button>
				</form>
			</aside>
		{/if}
	{/if}
</div>
