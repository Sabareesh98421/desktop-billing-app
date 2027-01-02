<script lang="ts">
	import Plus from '@lucide/svelte/icons/plus';
	import X from '@lucide/svelte/icons/x';
	import { MAX_TABS, tabStore, type WorkspaceTab } from '$lib/state/tabs.svelte';

	let {
		onSelectTab,
		onNewTab,
		onCloseTab
	}: {
		onSelectTab: (tab: WorkspaceTab) => void;
		onNewTab: () => void;
		onCloseTab: (tab: WorkspaceTab) => void;
	} = $props();

	let atMaxTabs = $derived(tabStore.tabs.length >= MAX_TABS);

	function handleTabAuxClick(event: MouseEvent, tab: WorkspaceTab) {
		if (event.button === 1) {
			event.preventDefault();
			onCloseTab(tab);
		}
	}
</script>

<div
	class="fixed inset-x-0 top-[var(--layout-topbar-height)] z-30 flex h-[var(--layout-tabbar-height)] items-stretch gap-gutter-xs border-b border-outline-variant bg-surface-container px-gutter-sm"
>
	<div
		role="tablist"
		aria-label="Open workspace tabs"
		class="flex min-w-0 flex-1 items-stretch gap-gutter-xs overflow-x-auto pt-1"
	>
		{#each tabStore.tabs as tab (tab.id)}
			{@const isActive = tab.id === tabStore.activeTabId}
			<div
				role="presentation"
				class="group flex max-w-52 shrink-0 items-center gap-gutter-xs rounded-t-sm border border-b-0 px-gutter-sm transition-colors {isActive
					? 'border-outline-variant border-t-2 border-t-primary bg-surface text-on-surface'
					: 'border-transparent bg-surface-container-high/70 text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface'}"
			>
				<button
					type="button"
					role="tab"
					aria-selected={isActive}
					title={`${tab.title} (${tab.path}) — Ctrl+Tab to cycle`}
					onclick={() => onSelectTab(tab)}
					onauxclick={(e) => handleTabAuxClick(e, tab)}
					class="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left font-heading text-label-sm {isActive
						? 'font-semibold text-on-surface'
						: 'font-medium text-on-surface-variant'}"
				>
					{#if tab.dirty}
						<span
							class="size-2 shrink-0 rounded-full bg-warning"
							title="Unsaved draft"
							aria-label="Unsaved draft"
						></span>
					{/if}
					<span class="truncate">{tab.title}</span>
				</button>
				<button
					type="button"
					aria-label={`Close ${tab.title} tab`}
					title="Close tab (Alt+W / Ctrl+W)"
					onclick={() => onCloseTab(tab)}
					class="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-on-surface-variant transition-opacity hover:bg-error-container hover:text-error focus-visible:opacity-100 {isActive
						? 'opacity-80'
						: 'opacity-0 group-hover:opacity-100'}"
				>
					<X class="size-3.5" aria-hidden="true" />
				</button>
			</div>
		{/each}

		<button
			type="button"
			aria-label="Open new tab"
			aria-disabled={atMaxTabs}
			title={atMaxTabs
				? `Maximum ${MAX_TABS} tabs open — close a tab first`
				: 'New tab (Alt+T / Ctrl+T / Ctrl+Shift+T)'}
			onclick={onNewTab}
			class="my-auto ml-gutter-xs inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-sm text-on-surface-variant transition-colors hover:bg-surface hover:text-primary {atMaxTabs
				? 'opacity-50'
				: ''}"
		>
			<Plus class="size-4" aria-hidden="true" />
		</button>
	</div>

	{#if tabStore.notice}
		<div
			role="status"
			aria-live="polite"
			class="my-auto flex shrink-0 items-center gap-gutter-xs rounded-sm border border-warning bg-warning-container px-gutter-sm py-0.5 text-label-sm font-medium text-on-warning-container"
		>
			<span class="max-w-60 truncate">{tabStore.notice}</span>
			<button
				type="button"
				aria-label="Dismiss tab notice"
				onclick={() => tabStore.clearNotice()}
				class="inline-flex size-4 cursor-pointer items-center justify-center rounded-sm hover:bg-warning/20"
			>
				<X class="size-3" aria-hidden="true" />
			</button>
		</div>
	{/if}
</div>
