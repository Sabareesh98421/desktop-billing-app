<script lang="ts">
	import type { Snippet } from 'svelte';
	import LayoutDashboard from '@lucide/svelte/icons/layout-dashboard';
	import ReceiptText from '@lucide/svelte/icons/receipt-text';
	import Package from '@lucide/svelte/icons/package';
	import Users from '@lucide/svelte/icons/users';
	import ChartColumn from '@lucide/svelte/icons/chart-column';
	import Settings from '@lucide/svelte/icons/settings';
	import PanelLeftClose from '@lucide/svelte/icons/panel-left-close';
	import PanelLeftOpen from '@lucide/svelte/icons/panel-left-open';
	import Menu from '@lucide/svelte/icons/menu';
	import X from '@lucide/svelte/icons/x';
	import { appConfig } from '$lib/config';
	import { Button } from '$lib/components/ui/button';

	let { children }: { children: Snippet } = $props();
	let collapsed = $state(false);
	let mobileOpen = $state(false);

	const navigation = [
		{ label: 'Dashboard', icon: LayoutDashboard, available: false },
		{ label: 'Billing counter', icon: ReceiptText, available: false },
		{ label: 'Inventory', icon: Package, available: true },
		{ label: 'Parties', icon: Users, available: false },
		{ label: 'Reports', icon: ChartColumn, available: false },
		{ label: 'Settings', icon: Settings, available: false }
	];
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
				<p class="truncate font-heading text-title-md font-semibold text-on-surface">Inventory</p>
				<p class="hidden text-label-sm text-on-surface-variant sm:block">Catalog and stock control</p>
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
			{#each navigation as item (item.label)}
				{@const Icon = item.icon}
				{#if item.available}
					<a
						href="/"
						aria-current="page"
						title={item.label}
						class="flex h-10 items-center gap-gutter-sm rounded-sm bg-primary-tint px-gutter-sm text-label-lg font-semibold text-on-primary-tint {collapsed
							? 'lg:justify-center lg:px-gutter-xs'
							: ''}"
						onclick={() => (mobileOpen = false)}
					>
						<Icon class="size-4 shrink-0" aria-hidden="true" />
						<span class={collapsed ? 'lg:hidden' : ''}>{item.label}</span>
					</a>
				{:else}
					<button
						type="button"
						disabled
						title={`${item.label} — not available yet`}
						class="flex h-10 w-full items-center gap-gutter-sm rounded-sm px-gutter-sm text-left text-label-lg text-on-surface-variant opacity-60 {collapsed
							? 'lg:justify-center lg:px-gutter-xs'
							: ''}"
					>
						<Icon class="size-4 shrink-0" aria-hidden="true" />
						<span class={collapsed ? 'lg:hidden' : ''}>{item.label}</span>
					</button>
				{/if}
			{/each}
		</nav>

		<div class="border-t border-outline-variant p-gutter-md text-label-sm text-on-surface-variant">
			<div class="hidden lg:block">
				{#if !collapsed}
					<p class="font-semibold text-on-surface">Phase 1 workspace</p>
					<p class="mt-gutter-xs">Offline inventory · SQLite</p>
				{:else}
					<p class="text-center" aria-label="Phase 1">P1</p>
				{/if}
			</div>
			<span class="lg:hidden">Phase 1 · Offline inventory</span>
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
</div>
