<script lang="ts" module>
	import type { Snippet } from 'svelte';

	export interface ShellFooterContext {
		setFooter(snippet: Snippet | null): void;
	}

	export const SHELL_FOOTER_KEY = Symbol('shell-footer');
</script>

<script lang="ts">
	import { onMount, setContext, tick } from 'svelte';
	import { goto } from '$app/navigation';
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
	import Search from '@lucide/svelte/icons/search';
	import X from '@lucide/svelte/icons/x';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import Plus from '@lucide/svelte/icons/plus';
	import Maximize2 from '@lucide/svelte/icons/maximize-2';
	import GripHorizontal from '@lucide/svelte/icons/grip-horizontal';
	import LogOut from '@lucide/svelte/icons/log-out';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import ShieldAlert from '@lucide/svelte/icons/shield-alert';
	import ShieldCheck from '@lucide/svelte/icons/shield-check';
	import { appConfig } from '$lib/config';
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
	import type { AuthStatus, Invoice, Party, Product } from '$lib/domain';
	import { runExecutedSqlAgentQuery } from '$lib/features/agent/engine';
	import { getAuthStatus, loginWithOtp, logout } from '$lib/features/auth';
	import { clearActiveDraft, listInvoices, listParties } from '$lib/features/billing';
	import { listProducts } from '$lib/features/inventory';
	import { getTaxSettings, isSafeBrandLogoDataUrl, loadGeneralPreferences, type AppLanguage } from '$lib/features/settings';
	import { navLabel, t } from '$lib/i18n';
	import { agentHistoryStore } from '$lib/state/agent-history.svelte';
	import { loadPageState, savePageState } from '$lib/state/persist';
	import { tabStore, type WorkspaceTab } from '$lib/state/tabs.svelte';
	import {
		checkBackendHealth,
		healthStore,
		reportTransportFailure,
		type BackendHealthStatus
	} from '$lib/state/health.svelte';
	import {
		APP_VERSION,
		UpdateBanner,
		initialUpdateState,
		type UpdateState
	} from '$lib/features/updater';
	import { buildGlobalSearchItems, type GlobalSearchItem } from './global-search';
	import { navigationItems, normalizePath } from './navigation';
	import TabBar from './TabBar.svelte';

	let {
		children,
		footer,
		currentPath = '/',
		hideSidebar = false
	}: {
		children: Snippet;
		footer?: Snippet;
		title?: string;
		subtitle?: string;
		currentPath?: string;
		hideSidebar?: boolean;
	} = $props();

	let activeFooter = $state<Snippet | null>(null);
	let effectiveFooter = $derived(activeFooter ?? footer ?? null);
	setContext<ShellFooterContext>(SHELL_FOOTER_KEY, {
		setFooter(snippet) {
			activeFooter = snippet;
		}
	});

	interface HealthBadgeConfig {
		label: string;
		dotClass: string;
		buttonClass: string;
		title: string;
	}

	const HEALTH_BADGE_MAP: Record<BackendHealthStatus, HealthBadgeConfig> = {
		checking: {
			label: 'Checking…',
			dotClass: 'bg-outline animate-pulse',
			buttonClass: 'border-outline-variant bg-surface-container-low text-on-surface-variant',
			title: 'Checking local SQLite backend health — click to recheck'
		},
		connected: {
			label: 'Connected',
			dotClass: 'bg-success',
			buttonClass:
				'border-outline-variant bg-surface-container-low text-on-surface-variant hover:bg-surface hover:text-on-surface',
			title: 'Local SQLite workspace connected — click to recheck'
		},
		offline: {
			label: 'Offline',
			dotClass: 'bg-warning',
			buttonClass: 'border-warning bg-warning-container text-on-warning-container',
			title: 'Desktop runtime offline — click to recheck'
		},
		degraded: {
			label: 'Degraded',
			dotClass: 'bg-error',
			buttonClass: 'border-error bg-error-container text-on-error-container',
			title: 'Backend health check reported an error — click to recheck'
		},
		'safe-mode': {
			label: 'Safe Mode',
			dotClass: 'bg-warning',
			buttonClass: 'border-warning bg-warning-container text-on-warning-container',
			title:
				'Signed in with Default Safe-Mode OTP: data entry only, deletions & reversals are blocked — click to recheck'
		}
	};

	let collapsed = $state(false);
	let shellHydrated = $state(false);
	let mobileOpen = $state(false);
	let globalSearch = $state('');
	let searchOpen = $state(false);
	let activeSearchIdx = $state(0);
	let globalSearchInput = $state<HTMLInputElement | null>(null);
	let searchProducts = $state<Product[]>([]);
	let searchInvoices = $state<Invoice[]>([]);
	let searchParties = $state<Party[]>([]);
	let searchFetching = $state(false);
	let lastSearchFetchAt = 0;
	let currentHash = $state('');

	let authStatus = $state<AuthStatus | null>(null);
	let loginMobile = $state('');
	let loginOtp = $state('');
	let loginPending = $state(false);
	let loginError = $state('');

	let agentOpen = $state(false);
	let aiEnabled = $state(false);
	let lang = $state<AppLanguage>('en');
	let businessName = $state('SVP');
	let shopPhone = $state('');
	let shopAddress = $state('');
	let brandLogoSrc = $state('/company-logo.svg');
	let topbarUpdate = $state<UpdateState>(initialUpdateState());
	let agentQuery = $state('');
	let agentRunning = $state(false);
	let agentPendingPrompt = $state('');
	let agentError = $state('');
	let agentHistory = $derived([...agentHistoryStore.entries].reverse());
	let agentScrollEl = $state<HTMLElement | null>(null);
	let agentPos = $state<{ x: number; y: number } | null>(null);
	let dragState = $state<{ startX: number; startY: number; origX: number; origY: number } | null>(
		null
	);
	let agentPanelEl = $state<HTMLElement | null>(null);

	const quickLinks = navigationItems.flatMap((item) => [
		{ label: item.label, href: item.href },
		...(item.children?.map((c) => ({ label: `${item.label} · ${c.label}`, href: c.href })) ?? [])
	]);

	let searchResults = $derived(
		buildGlobalSearchItems(globalSearch, searchProducts, searchInvoices, searchParties, quickLinks)
	);
	let showSearchDropdown = $derived(searchOpen || globalSearch.trim().length > 0);
	let effectiveHealthStatus = $derived<BackendHealthStatus>(
		authStatus?.session?.safeMode && healthStore.status === 'connected'
			? 'safe-mode'
			: healthStore.status
	);
	let healthBadge = $derived(HEALTH_BADGE_MAP[effectiveHealthStatus]);
	let healthTitle = $derived(
		healthStore.errorMessage
			? `${healthBadge.title} (${healthStore.errorMessage})`
			: healthStore.lastCheckedAt
				? `${healthBadge.title} (Last checked: ${healthStore.lastCheckedAt})`
				: healthBadge.title
	);

	async function ensureSearchIndex(force = false) {
		if (searchFetching) return;
		if (!force && lastSearchFetchAt > 0 && Date.now() - lastSearchFetchAt < 5000) return;
		searchFetching = true;
		const [pRes, iRes, partyRes] = await Promise.all([
			listProducts(),
			listInvoices(),
			listParties()
		]);
		searchFetching = false;
		lastSearchFetchAt = Date.now();
		if (pRes.ok) searchProducts = pRes.data;
		if (iRes.ok) searchInvoices = iRes.data;
		if (partyRes.ok) searchParties = partyRes.data;
		const firstError = !pRes.ok
			? pRes.error
			: !iRes.ok
				? iRes.error
				: !partyRes.ok
					? partyRes.error
					: null;
		if (firstError) reportTransportFailure(firstError);
	}

	function selectGlobalSearchItem(item: GlobalSearchItem) {
		searchOpen = false;
		globalSearch = '';
		activeSearchIdx = 0;
		void goto(item.href);
	}

	function handleGlobalSearchKeydown(event: KeyboardEvent) {
		if (event.key === 'ArrowDown' && searchResults.length > 0) {
			event.preventDefault();
			searchOpen = true;
			activeSearchIdx = (activeSearchIdx + 1) % searchResults.length;
		} else if (event.key === 'ArrowUp' && searchResults.length > 0) {
			event.preventDefault();
			searchOpen = true;
			activeSearchIdx = (activeSearchIdx - 1 + searchResults.length) % searchResults.length;
		} else if (event.key === 'Enter' && searchResults.length > 0) {
			event.preventDefault();
			selectGlobalSearchItem(searchResults[activeSearchIdx] ?? searchResults[0]);
		} else if (event.key === 'Escape') {
			searchOpen = false;
			globalSearch = '';
			activeSearchIdx = 0;
			globalSearchInput?.blur();
		}
	}

	let lastSyncedPath = '';
	let tabBootstrapped = false;
	let pendingCloseTab = $state<WorkspaceTab | null>(null);

	function navigateToPath(href: string) {
		lastSyncedPath = normalizePath(href);
		void goto(href);
	}

	function openInNewTab(href: string) {
		const created = tabStore.openTab(href);
		if (!created) return;
		navigateToPath(href);
	}

	function handleSelectTab(tab: WorkspaceTab) {
		const target = tabStore.activateTab(tab.id);
		if (!target) return;
		navigateToPath(target.path);
	}

	function finalizeCloseTab(tab: WorkspaceTab) {
		const { nextActiveTab, closedTabId } = tabStore.closeTab(tab.id);
		clearActiveDraft(closedTabId);
		pendingCloseTab = null;
		if (normalizePath(currentPath) !== nextActiveTab.path) navigateToPath(nextActiveTab.path);
	}

	function handleCloseTab(tab: WorkspaceTab) {
		if (tab.dirty) {
			pendingCloseTab = tab;
			return;
		}
		finalizeCloseTab(tab);
	}

	function handleCycleTab(delta: 1 | -1) {
		const next = tabStore.cycleTab(delta);
		navigateToPath(next.path);
	}

	function handleNavClick(
		event: MouseEvent,
		href: string,
		closeMobile = false,
		isHashLink = false,
		hashPart = ''
	) {
		if (event.ctrlKey || event.metaKey) {
			event.preventDefault();
			openInNewTab(href);
			if (closeMobile) mobileOpen = false;
			return;
		}
		if (isHashLink) currentHash = hashPart;
		if (closeMobile) mobileOpen = false;
	}

	function handleNavAuxClick(event: MouseEvent, href: string) {
		if (event.button === 1) {
			event.preventDefault();
			openInNewTab(href);
		}
	}

	function handleGlobalKeydown(event: KeyboardEvent) {
		const key = event.key.toLowerCase();
		const target = event.target as HTMLElement | null;
		const isEditable = Boolean(
			target?.closest('input, textarea, select, [contenteditable="true"]')
		);
		const hasDialog = Boolean(document.querySelector('[role="dialog"]'));
		if (!hasDialog && event.ctrlKey && !event.metaKey && !event.altKey && event.key === 'Tab') {
			event.preventDefault();
			handleCycleTab(event.shiftKey ? -1 : 1);
			return;
		}
		if (!hasDialog && !isEditable && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
			if (key === 't') {
				event.preventDefault();
				openInNewTab('/billing');
				return;
			}
			if (key === 'w') {
				event.preventDefault();
				handleCloseTab(tabStore.activeTab);
				return;
			}
		}
		if (
			!hasDialog &&
			(event.ctrlKey || event.metaKey) &&
			!event.altKey &&
			event.shiftKey &&
			key === 't' &&
			!isEditable
		) {
			event.preventDefault();
			openInNewTab('/billing');
			return;
		}
		if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
			if (key === 'k' && globalSearchInput && globalSearchInput.offsetParent !== null) {
				event.preventDefault();
				globalSearchInput.focus();
				searchOpen = true;
				return;
			}
			if (key === 'b' && currentPath !== '/billing' && !hasDialog) {
				event.preventDefault();
				void goto('/billing');
				return;
			}
			if (!hasDialog && key === 't' && !isEditable) {
				event.preventDefault();
				openInNewTab('/billing');
				return;
			}
			if (!hasDialog && key === 'w' && !isEditable) {
				event.preventDefault();
				handleCloseTab(tabStore.activeTab);
				return;
			}
		}
		if (event.key === 'Escape') {
			if (searchOpen) {
				searchOpen = false;
				globalSearchInput?.blur();
			} else if (agentOpen) {
				agentOpen = false;
				agentPos = null;
			} else if (mobileOpen) {
				mobileOpen = false;
			}
		}
	}

	function handleSearchFocusOut(event: FocusEvent) {
		const container = event.currentTarget as HTMLElement | null;
		if (!container?.contains(event.relatedTarget as Node | null)) {
			searchOpen = false;
		}
	}

	function clampAgentPosition(x: number, y: number): { x: number; y: number } {
		const width = agentPanelEl?.offsetWidth ?? 384;
		const height = agentPanelEl?.offsetHeight ?? 320;
		const margin = 8;
		const topMin = 100;
		return {
			x: Math.min(Math.max(margin, x), Math.max(margin, window.innerWidth - width - margin)),
			y: Math.min(Math.max(topMin, y), Math.max(topMin, window.innerHeight - height - margin))
		};
	}

	function startAgentDrag(event: PointerEvent) {
		if (event.button !== 0 || (event.target as HTMLElement | null)?.closest('a,button') || !agentPanelEl)
			return;
		const rect = agentPanelEl.getBoundingClientRect();
		dragState = {
			startX: event.clientX,
			startY: event.clientY,
			origX: rect.left,
			origY: rect.top
		};
		agentPos = { x: rect.left, y: rect.top };
	}

	function moveAgentDrag(event: PointerEvent) {
		if (!dragState) return;
		agentPos = clampAgentPosition(
			dragState.origX + (event.clientX - dragState.startX),
			dragState.origY + (event.clientY - dragState.startY)
		);
	}

	function endAgentDrag() {
		dragState = null;
	}

	function handleWindowResize() {
		if (agentPos) agentPos = clampAgentPosition(agentPos.x, agentPos.y);
	}

	async function scrollAgentToBottom() {
		await tick();
		if (agentScrollEl) {
			agentScrollEl.scrollTop = agentScrollEl.scrollHeight;
		}
	}

	async function submitQuickPrompt(raw: string) {
		const q = raw.trim();
		if (!q || agentRunning) return;
		agentQuery = '';
		agentPendingPrompt = q;
		agentRunning = true;
		agentError = '';
		await scrollAgentToBottom();
		const res = await runExecutedSqlAgentQuery(q, { lang });
		agentRunning = false;
		agentPendingPrompt = '';
		if (res.mode === 'offline-preview' && !res.sqlPreview.startsWith('-- No SQL generated')) {
			agentError = t(lang, 'agent.offlineError');
		}
		agentHistoryStore.add(res);
		await scrollAgentToBottom();
	}

	async function runQuickAgent(event: SubmitEvent) {
		event.preventDefault();
		await submitQuickPrompt(agentQuery);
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

	const appInitials = $derived(
		appConfig.app.name
			.split(/\s+/)
			.filter(Boolean)
			.slice(0, 2)
			.map((w) => w[0]?.toUpperCase() ?? '')
			.join('') || 'DB'
	);

	function syncAiPreference() {
		const prefs = loadGeneralPreferences();
		aiEnabled = prefs.aiEnabled;
		lang = prefs.language;
		if (prefs.businessName.trim()) {
			businessName = prefs.businessName.trim();
		}
		brandLogoSrc = isSafeBrandLogoDataUrl(prefs.brandLogoDataUrl)
			? prefs.brandLogoDataUrl
			: '/company-logo.svg';
		if (!aiEnabled) {
			agentOpen = false;
			agentPos = null;
		}
	}

	let shopMetaLine = $derived(
		[shopPhone ? `Ph: ${shopPhone}` : '', shopAddress].filter(Boolean).join(' · ')
	);

	async function syncBusinessNameFromDb() {
		const taxRes = await getTaxSettings();
		if (!taxRes.ok) {
			reportTransportFailure(taxRes.error);
			return;
		}
		shopPhone = (taxRes.data.phone ?? '').trim();
		shopAddress = (taxRes.data.address ?? '').trim();
		if (taxRes.data.companyName.trim()) {
			const dbName = taxRes.data.companyName.trim();
			const localName = loadGeneralPreferences().businessName.trim();
			// Avoid overwriting a freshly saved custom local brand name with the factory default "My Business"
			if (dbName !== 'My Business' || !localName || localName === 'SVP') {
				businessName = dbName;
			}
		}
	}

	async function refreshAuthStatus() {
		const res = await getAuthStatus();
		if (!res.ok) {
			reportTransportFailure(res.error);
			return;
		}
		authStatus = res.data;
	}

	async function handleOtpLogin(event: SubmitEvent) {
		event.preventDefault();
		if (loginPending) return;
		loginError = '';
		if (!loginMobile.trim() || !loginOtp.trim()) {
			loginError = t(lang, 'auth.enterBoth');
			return;
		}
		loginPending = true;
		const res = await loginWithOtp(loginMobile, loginOtp);
		loginPending = false;
		if (!res.ok) {
			loginError = res.error.message;
			return;
		}
		loginOtp = '';
		await refreshAuthStatus();
		void checkBackendHealth({ safeMode: Boolean(authStatus?.session?.safeMode) });
		window.dispatchEvent(new Event('desktop-billing:auth-changed'));
	}

	async function handleLogout() {
		await logout();
		await refreshAuthStatus();
		void checkBackendHealth({ safeMode: false });
		window.dispatchEvent(new Event('desktop-billing:auth-changed'));
	}

	$effect(() => {
		const next = normalizePath(currentPath);
		mobileOpen = false;
		if (!tabBootstrapped) {
			tabBootstrapped = true;
			const activePath = tabStore.activeTab.path;
			if (next === '/' && activePath !== '/') {
				lastSyncedPath = activePath;
				void goto(activePath, { replaceState: true });
				return;
			}
			lastSyncedPath = next;
			tabStore.updateActiveTabPath(next);
			return;
		}
		if (next === lastSyncedPath) return;
		lastSyncedPath = next;
		tabStore.updateActiveTabPath(next);
	});

	$effect(() => {
		if (!shellHydrated) return;
		savePageState('shell', {
			collapsed,
			agentOpen
		});
	});

	onMount(() => {
		const savedShell = loadPageState<{
			collapsed: boolean;
			agentOpen: boolean;
		}>('shell', { collapsed: false, agentOpen: false });
		collapsed = savedShell.collapsed;
		agentHistoryStore.hydrate();
		syncAiPreference();
		if (aiEnabled) agentOpen = savedShell.agentOpen;
		shellHydrated = true;
		void (async () => {
			await refreshAuthStatus();
			await checkBackendHealth({ safeMode: Boolean(authStatus?.session?.safeMode) });
			void syncBusinessNameFromDb();
		})();
		currentHash = window.location.hash;
		const syncHash = () => {
			currentHash = window.location.hash;
		};
		const onTaxChanged = () => {
			void syncBusinessNameFromDb();
		};
		const onUpdateState = (e: Event) => {
			const detail = (e as CustomEvent<UpdateState>).detail;
			if (detail) topbarUpdate = detail;
		};
		window.addEventListener('desktop-billing:prefs-changed', syncAiPreference);
		window.addEventListener('desktop-billing:tax-changed', onTaxChanged);
		window.addEventListener('desktop-billing:update-state', onUpdateState);
		window.addEventListener('storage', syncAiPreference);
		window.addEventListener('hashchange', syncHash);
		return () => {
			window.removeEventListener('desktop-billing:prefs-changed', syncAiPreference);
			window.removeEventListener('desktop-billing:tax-changed', onTaxChanged);
			window.removeEventListener('desktop-billing:update-state', onUpdateState);
			window.removeEventListener('storage', syncAiPreference);
			window.removeEventListener('hashchange', syncHash);
		};
	});
</script>

<svelte:window
	onkeydown={handleGlobalKeydown}
	onpointermove={moveAgentDrag}
	onpointerup={endAgentDrag}
	onpointercancel={endAgentDrag}
	onblur={endAgentDrag}
	onresize={handleWindowResize}
/>

<div class="min-h-dvh bg-background text-on-background">
	<!-- Stitch Global Top Bar (56px) -->
	<header
		class="fixed inset-x-0 top-0 z-40 flex h-[var(--layout-topbar-height)] items-center justify-between gap-gutter-md border-b border-outline-variant bg-surface px-gutter-md"
	>
		<!-- Left: Brand + Mobile Menu -->
		<div class="flex shrink-0 items-center gap-gutter-sm">
			<Button
				variant="ghost"
				size="icon-sm"
				class="rounded-sm {hideSidebar ? '' : 'lg:hidden'}"
				aria-label="Open navigation"
				onclick={() => (mobileOpen = true)}
			>
				<Menu />
			</Button>
			<a
				href="/dashboard"
				aria-label={businessName}
				title={shopMetaLine ? `${businessName} · ${shopMetaLine}` : businessName}
				onclick={(e) => handleNavClick(e, '/dashboard')}
				onauxclick={(e) => handleNavAuxClick(e, '/dashboard')}
				class="flex min-w-0 items-center gap-2"
			>
				<img
					src={brandLogoSrc}
					alt={businessName}
					class="h-9 max-w-28 w-auto shrink-0 rounded-xs object-contain"
				/>
				<span class="hidden min-w-0 sm:flex sm:flex-col">
					<span class="max-w-52 truncate font-heading text-body-md leading-tight font-bold text-on-surface">
						{businessName}
					</span>
					{#if shopMetaLine}
						<span class="max-w-56 truncate text-[11px] leading-tight text-on-surface-variant">
							{shopMetaLine}
						</span>
					{/if}
				</span>
			</a>
		</div>

		<!-- Center: Quick Screen Jump (Ctrl+K) -->
		<div class="relative hidden max-w-xl flex-1 md:block" onfocusout={handleSearchFocusOut}>
			<Search
				class="pointer-events-none absolute top-1/2 left-gutter-sm size-4 -translate-y-1/2 text-on-surface-variant"
				aria-hidden="true"
			/>
			<input
				bind:this={globalSearchInput}
				data-global-search
				type="search"
				role="combobox"
				aria-expanded={showSearchDropdown}
				aria-controls="global-quick-jump"
				aria-autocomplete="list"
				autocomplete="off"
				value={globalSearch}
				oninput={(e) => {
					globalSearch = e.currentTarget.value;
					searchOpen = true;
					activeSearchIdx = 0;
					void ensureSearchIndex();
				}}
				onclick={() => {
					searchOpen = true;
					void ensureSearchIndex();
				}}
				onfocus={() => {
					searchOpen = true;
					void ensureSearchIndex();
				}}
				onkeydown={handleGlobalSearchKeydown}
				placeholder={t(lang, 'topbar.searchPlaceholder')}
				aria-label={t(lang, 'topbar.searchPlaceholder')}
				class="h-9 w-full rounded-sm border border-outline-variant bg-surface-container-low pr-gutter-md pl-9 text-body-sm text-on-surface placeholder:text-on-surface-variant transition-colors focus:border-primary focus:bg-surface focus:ring-1 focus:ring-primary focus:outline-none"
			/>
			{#if showSearchDropdown}
				<div
					id="global-quick-jump"
					role="listbox"
					aria-label="Search results"
					class="absolute inset-x-0 top-10 z-50 max-h-80 overflow-y-auto divide-y divide-outline-variant rounded-card border border-outline-variant bg-surface shadow-sm"
				>
					{#if searchResults.length === 0}
						<p class="px-gutter-sm py-gutter-sm text-body-sm text-on-surface-variant">
							{t(lang, 'topbar.noMatches')}
						</p>
					{:else}
						<div class="p-gutter-xs">
							{#each searchResults as item, idx (item.id)}
								<button
									type="button"
									role="option"
									aria-selected={idx === activeSearchIdx}
									onmousedown={(e) => e.preventDefault()}
									onclick={() => selectGlobalSearchItem(item)}
									class="flex w-full cursor-pointer items-center justify-between gap-gutter-sm rounded-sm px-gutter-sm py-1.5 text-left text-body-sm text-on-surface hover:bg-surface-container-low {idx ===
									activeSearchIdx
										? 'bg-primary-tint/50'
										: ''}"
								>
									<span class="min-w-0 truncate">
										<span class="font-medium">{item.title}</span>
										<span class="ml-1.5 text-label-sm text-on-surface-variant">{item.subtitle}</span>
									</span>
									{#if item.meta}
										<span
											class="tabular-mono shrink-0 text-mono-sm {item.metaTone === 'success'
												? 'text-success'
												: item.metaTone === 'error'
													? 'text-error'
													: 'text-on-surface-variant'}"
										>
											{item.meta}
										</span>
									{/if}
								</button>
							{/each}
						</div>
					{/if}
				</div>
			{/if}
		</div>

		<!-- Right: Counter CTA (Ctrl+B), Synced Pill, Store Chip -->
		<div class="flex shrink-0 items-center gap-gutter-sm">
			{#if currentPath !== '/billing'}
				<a
					href="/billing"
					onclick={(e) => handleNavClick(e, '/billing')}
					onauxclick={(e) => handleNavAuxClick(e, '/billing')}
					class="inline-flex h-9 items-center gap-gutter-xs rounded-sm bg-primary px-gutter-md text-label-lg font-semibold text-on-primary transition-colors hover:bg-primary-container"
				>
					<ReceiptText class="size-4" aria-hidden="true" />
					<span>{t(lang, 'topbar.counter')}</span>
					<kbd
						class="tabular-mono ml-1 hidden rounded-sm bg-primary-container px-1.5 py-0.5 text-mono-sm text-on-primary-container sm:inline"
						>Ctrl+B</kbd
					>
				</a>
			{/if}

			<button
				type="button"
				onclick={() => window.dispatchEvent(new Event('desktop-billing:check-updates'))}
				disabled={topbarUpdate.phase === 'checking' || topbarUpdate.phase === 'downloading' || topbarUpdate.phase === 'installing'}
				title={`Current version v${APP_VERSION} — click to check for updates`}
				class="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-sm border px-gutter-sm text-label-sm font-semibold transition-colors {topbarUpdate.phase === 'available' || topbarUpdate.phase === 'ready'
					? 'border-warning bg-warning-container text-on-warning-container'
					: 'border-outline-variant bg-surface-container-low text-on-surface-variant hover:bg-surface hover:text-on-surface'}"
			>
				<RefreshCw
					class="size-3.5 {topbarUpdate.phase === 'checking' || topbarUpdate.phase === 'downloading' || topbarUpdate.phase === 'installing'
						? 'animate-spin'
						: ''}"
					aria-hidden="true"
				/>
				<span class="hidden md:inline">
					{#if topbarUpdate.phase === 'checking'}
						Checking…
					{:else if topbarUpdate.phase === 'downloading'}
						Updating{topbarUpdate.progressPercent !== null ? ` ${topbarUpdate.progressPercent}%` : '…'}
					{:else if topbarUpdate.phase === 'ready' || topbarUpdate.phase === 'available'}
						Update v{topbarUpdate.latestVersion}
					{:else}
						Updates · v{APP_VERSION}
					{/if}
				</span>
			</button>

			<button
				type="button"
				aria-live="polite"
				onclick={() =>
					void checkBackendHealth({ safeMode: Boolean(authStatus?.session?.safeMode) })}
				title={healthTitle}
				class="flex cursor-pointer items-center gap-1.5 rounded-sm border px-gutter-sm py-1 text-label-sm font-semibold transition-colors {healthBadge.buttonClass}"
			>
				{#if effectiveHealthStatus === 'safe-mode'}
					<ShieldAlert class="size-3.5" aria-hidden="true" />
					<span class="hidden sm:inline">{t(lang, 'topbar.safeMode')}</span>
					<span class="sm:hidden">{healthBadge.label}</span>
				{:else}
					<span class="size-2 rounded-full {healthBadge.dotClass}" aria-hidden="true"></span>
					<span>{healthBadge.label}</span>
				{/if}
			</button>

			{#if authStatus?.session}
				<div class="hidden items-center gap-gutter-xs sm:flex">
					<a
						href="/settings#general"
						class="flex items-center gap-gutter-xs rounded-sm px-gutter-sm py-1 text-on-surface transition-colors hover:bg-surface-container-low"
						title={`${authStatus.session.userName} (${authStatus.session.role})`}
					>
						<span
							class="flex size-7 items-center justify-center rounded-full bg-primary-tint text-label-sm font-semibold text-on-primary-tint"
						>
							{authStatus.session.userName.slice(0, 2).toUpperCase()}
						</span>
						<span class="max-w-28 truncate text-body-sm font-medium text-on-surface">
							{authStatus.session.userName}
						</span>
					</a>
					<Button
						type="button"
						variant="ghost"
						size="icon-sm"
						class="rounded-sm"
						aria-label="Sign out"
						title="Sign out"
						onclick={handleLogout}
					>
						<LogOut class="size-4" />
					</Button>
				</div>
			{:else}
				<a
					href="/settings"
					class="hidden items-center gap-gutter-xs rounded-sm px-gutter-sm py-1 text-on-surface transition-colors hover:bg-surface-container-low sm:flex"
					title="Workspace settings"
				>
					<span
						class="flex size-7 items-center justify-center rounded-full bg-primary-tint text-label-sm font-semibold text-on-primary-tint"
					>
						{appInitials}
					</span>
					<span class="text-body-sm font-medium text-on-surface">Store</span>
				</a>
			{/if}
		</div>
	</header>

	<TabBar
		onSelectTab={handleSelectTab}
		onNewTab={() => openInNewTab('/billing')}
		onCloseTab={handleCloseTab}
	/>

	{#if mobileOpen}
		<button
			type="button"
			class="fixed inset-0 top-[var(--layout-header-offset)] z-40 bg-inverse-surface/40 {hideSidebar
				? ''
				: 'lg:hidden'}"
			aria-label="Close navigation"
			onclick={() => (mobileOpen = false)}
		></button>
	{/if}

	<!-- Stitch Left Sidebar (240px collapsible to 64px) -->
	<aside
		class="fixed bottom-0 left-0 top-[var(--layout-header-offset)] z-50 w-[var(--layout-sidebar-width)] flex-col border-r border-outline-variant bg-surface {hideSidebar
			? ''
			: 'lg:z-30 lg:flex'} {mobileOpen ? 'flex' : 'hidden'} {!hideSidebar && collapsed
			? 'lg:w-[var(--layout-sidebar-rail)]'
			: ''}"
		aria-label="Primary navigation"
	>
		<div
			class="flex items-center justify-between border-b border-outline-variant p-gutter-sm {hideSidebar
				? ''
				: 'lg:hidden'}"
		>
			<div class="flex items-center gap-2 px-gutter-xs">
				<img src={brandLogoSrc} alt={businessName} class="h-7 max-w-20 w-auto shrink-0 rounded-xs object-contain" />
				<span class="max-w-36 truncate font-heading text-body-sm font-bold text-on-surface">{businessName}</span>
			</div>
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

		<nav class="flex-1 space-y-1 overflow-y-auto p-gutter-sm" aria-label="Application">
			{#each navigationItems as item (item.id)}
				{@const Icon = icons[item.id]}
				{@const hasActiveChild = item.children?.some((c) => c.href === currentPath) ?? false}
				{@const isCurrent = currentPath === item.href || hasActiveChild}
				<div>
					<div class="group flex items-center gap-0.5">
						<a
							href={item.href}
							aria-current={currentPath === item.href && !item.children ? 'page' : undefined}
							title={item.label}
							class="flex min-w-0 flex-1 items-center gap-gutter-sm rounded-sm border-l-4 px-gutter-sm py-2 transition-colors {isCurrent
								? 'border-primary bg-primary-tint text-label-lg font-semibold text-on-primary-tint'
								: 'border-transparent text-body-md text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface'} {!hideSidebar &&
							collapsed
								? 'lg:justify-center lg:border-l-0 lg:px-gutter-xs'
								: ''}"
							onclick={(e) => handleNavClick(e, item.href, true)}
							onauxclick={(e) => handleNavAuxClick(e, item.href)}
						>
							<Icon class="size-4 shrink-0" aria-hidden="true" />
							<span class={!hideSidebar && collapsed ? 'lg:hidden' : ''}>{navLabel(lang, item.id, item.label)}</span>
						</a>
						<button
							type="button"
							aria-label={`Open ${item.label} in new tab`}
							title={`Open ${item.label} in new tab (Ctrl+Click)`}
							onclick={() => {
								openInNewTab(item.href);
								mobileOpen = false;
							}}
							class="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-sm text-on-surface-variant opacity-0 transition-opacity hover:bg-surface-container-high hover:text-primary focus-visible:opacity-100 group-hover:opacity-100 {!hideSidebar &&
							collapsed
								? 'lg:hidden'
								: ''}"
						>
							<Plus class="size-3.5" aria-hidden="true" />
						</button>
					</div>
					{#if item.children && isCurrent && (hideSidebar || !collapsed)}
						<div class="mt-0.5 flex flex-col">
							{#each item.children as child, idx (child.href)}
								{@const isHashLink = child.href.includes('#')}
								{@const hashPart = isHashLink ? `#${child.href.split('#')[1]}` : ''}
								{@const childActive = isHashLink
									? currentPath === item.href && (currentHash === hashPart || (!currentHash && idx === 0))
									: child.href === currentPath}
								{@const isLast = idx === item.children.length - 1}
								<div class="relative py-0.5 pl-9">
									<span
										aria-hidden="true"
										class="absolute top-0 left-5 h-1/2 w-3.5 rounded-bl-md border-b border-l border-outline-variant"
									></span>
									{#if !isLast}
										<span
											aria-hidden="true"
											class="absolute top-1/2 bottom-0 left-5 w-px bg-outline-variant"
										></span>
									{/if}
									<a
										href={child.href}
										aria-current={childActive ? 'page' : undefined}
										class="block rounded-sm px-2.5 py-1.5 text-body-sm transition-colors {childActive
											? 'bg-primary-tint/60 font-semibold text-primary'
											: 'text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface'}"
										onclick={(e) => handleNavClick(e, child.href, true, isHashLink, hashPart)}
										onauxclick={(e) => handleNavAuxClick(e, child.href)}
									>
										{navLabel(lang, child.label, child.label)}
									</a>
								</div>
							{/each}
						</div>
					{/if}
				</div>
			{/each}
		</nav>

		<div class="border-t border-outline-variant p-gutter-sm text-body-sm text-on-surface-variant">
			{#if !hideSidebar}
				<button
					type="button"
					aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
					class="hidden w-full cursor-pointer items-center gap-gutter-sm rounded-sm px-gutter-sm py-2 text-on-surface-variant transition-colors hover:bg-surface-container-low hover:text-on-surface lg:flex {collapsed
						? 'justify-center px-0'
						: ''}"
					onclick={() => (collapsed = !collapsed)}
				>
					{#if collapsed}
						<PanelLeftOpen class="size-4 shrink-0" aria-hidden="true" />
					{:else}
						<PanelLeftClose class="size-4 shrink-0" aria-hidden="true" />
						<span>{t(lang, 'nav.collapseRail')}</span>
					{/if}
				</button>
			{/if}
			<div class="flex items-center justify-between px-gutter-sm {hideSidebar ? '' : 'lg:hidden'}">
				<span class="text-label-sm">Offline workspace · SQLite</span>
				{#if authStatus?.session}
					<button
						type="button"
						onclick={handleLogout}
						class="inline-flex cursor-pointer items-center gap-1 rounded-sm px-2 py-1 text-label-sm font-semibold text-error hover:bg-error-container"
					>
						<LogOut class="size-3.5" aria-hidden="true" /> Sign out
					</button>
				{/if}
			</div>
		</div>
	</aside>

	<div
		class="flex min-h-dvh flex-col pt-[var(--layout-header-offset)] {hideSidebar
			? ''
			: collapsed
				? 'lg:pl-[var(--layout-sidebar-rail)]'
				: 'lg:pl-[var(--layout-sidebar-width)]'}"
	>
		<UpdateBanner />
		<main class="flex-1">
			<div class="mx-auto max-w-[var(--layout-content-max)] p-page-margin {effectiveFooter ? 'pb-gutter-lg' : 'pb-24'}">
				{@render children()}
			</div>
		</main>
		{#if effectiveFooter}
			<div class="sticky bottom-0 z-20 border-t border-outline-variant bg-surface px-gutter-lg py-gutter-sm">
				<div class="mx-auto max-w-[var(--layout-content-max)]">
					{@render effectiveFooter()}
				</div>
			</div>
		{/if}
	</div>

	<!-- Stitch Floating Agent FAB & Draggable Drawer (hidden when Local AI is disabled or on /agent) -->
	{#if aiEnabled && currentPath !== '/agent'}
		{#if !agentOpen}
			<button
				type="button"
				onclick={() => (agentOpen = true)}
				aria-label="Open Quick Query Agent (Tamil & SQL)"
				title="Agent (தமிழ் / SQL)"
				class="fixed right-gutter-lg z-40 inline-flex size-12 cursor-pointer items-center justify-center rounded-full bg-primary text-on-primary shadow-sm transition-colors hover:bg-primary-container {effectiveFooter
					? 'bottom-24'
					: 'bottom-gutter-lg'}"
			>
				<Sparkles class="size-5" aria-hidden="true" />
			</button>
		{:else}
			<aside
				bind:this={agentPanelEl}
				aria-label="Quick Query Agent"
				style={agentPos ? `left:${agentPos.x}px;top:${agentPos.y}px;right:auto;bottom:auto;` : undefined}
				class="fixed right-3 z-50 flex max-h-[min(32rem,calc(100dvh-6rem))] w-[min(25rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-card border border-outline-variant bg-surface shadow-sm sm:right-gutter-lg {effectiveFooter
					? 'bottom-24'
					: 'bottom-gutter-lg'}"
			>
				<header
					role="toolbar"
					tabindex="-1"
					aria-label="Quick Query Agent controls"
					onpointerdown={startAgentDrag}
					class="flex shrink-0 touch-none cursor-move select-none items-center justify-between gap-gutter-sm border-b border-outline-variant bg-surface-container-low px-gutter-md py-1.5"
				>
					<div class="flex items-center gap-1.5 text-label-sm font-semibold text-primary uppercase">
						<GripHorizontal class="size-4" aria-hidden="true" />
						<span>{t(lang, 'agent.dragTitle')}</span>
					</div>
					<div class="flex items-center gap-1">
						{#if agentHistory.length > 0}
							<button
								type="button"
								onclick={() => {
									agentHistoryStore.clear();
									agentError = '';
								}}
								class="cursor-pointer rounded-sm px-1.5 py-0.5 text-label-sm text-on-surface-variant hover:bg-surface-container hover:text-on-surface"
							>
								Clear
							</button>
						{/if}
						<a
							href="/agent"
							title="Expand to full view"
							aria-label="Expand to full view"
							class="rounded-sm p-1 text-on-surface-variant hover:bg-surface-container hover:text-primary"
						>
							<Maximize2 class="size-4" aria-hidden="true" />
						</a>
						<button
							type="button"
							aria-label="Close Quick Query Agent"
							class="cursor-pointer rounded-sm p-1 text-on-surface-variant hover:bg-surface-container hover:text-on-surface"
							onclick={() => {
								agentOpen = false;
								agentPos = null;
							}}
						>
							<X class="size-4" aria-hidden="true" />
						</button>
					</div>
				</header>
				<div
					bind:this={agentScrollEl}
					class="min-h-40 flex-1 space-y-gutter-sm overflow-y-auto p-gutter-md text-body-sm"
				>
					{#if agentHistory.length === 0 && !agentPendingPrompt}
						<p class="text-on-surface-variant">
							Ask in <span class="font-semibold text-on-surface">தமிழ்</span> or English:
						</p>
						<div class="flex flex-wrap gap-1.5">
							{#each (lang === 'ta'
								? ['மொத்த இருப்பு எவ்வளவு?', 'இன்றைய விற்பனை?', 'குறைந்த இருப்பு']
								: ['How many total products?', "Today's sales?", 'Low stock items']) as chip (chip)}
								<button
									type="button"
									onclick={() => void submitQuickPrompt(chip)}
									class="cursor-pointer rounded-sm border border-outline-variant bg-surface-container-low px-2 py-1 text-label-sm text-on-surface hover:border-primary hover:bg-primary-tint/40"
								>
									{chip}
								</button>
							{/each}
						</div>
					{/if}

					{#each agentHistory as entry (entry.id)}
						<div class="space-y-1.5">
							<div class="flex justify-end">
								<p class="max-w-[85%] rounded-sm bg-primary px-2.5 py-1.5 text-body-sm text-on-primary">
									{entry.prompt}
								</p>
							</div>
							<div
								class="space-y-gutter-xs rounded-sm border p-gutter-sm {entry.blocked
									? 'border-error bg-error-container text-on-error-container'
									: 'border-outline-variant bg-surface-container-low text-on-surface'}"
							>
								<div class="flex items-center justify-between gap-gutter-xs">
									<span class="text-label-sm font-semibold text-on-surface-variant">
										{entry.mode === 'deterministic-sql'
											? 'Executed SQL'
											: entry.mode === 'local-llm-sql'
												? 'Local AI SQL'
												: entry.mode === 'blocked'
													? 'Blocked'
													: 'Offline Preview'}
									</span>
									<span
										class="tabular-mono rounded-sm px-1.5 py-0.5 text-label-sm font-semibold {entry
											.evalReport.status === 'verified'
											? 'bg-success-container text-on-success-container'
											: entry.evalReport.status === 'failed'
												? 'bg-error-container text-on-error-container'
												: 'bg-warning-container text-on-warning-container'}"
									>
										{entry.evalReport.status === 'verified'
											? `Verified ${entry.evalReport.passedCount}/${entry.evalReport.totalCount}`
											: entry.evalReport.status === 'failed'
												? `Failed ${entry.evalReport.passedCount}/${entry.evalReport.totalCount}`
												: 'Unverified'}
									</span>
								</div>
								<p>{entry.summary}</p>
								{#if entry.metrics.length > 0}
									<div class="flex flex-wrap gap-1.5 pt-1">
										{#each entry.metrics as m (m.label)}
											<span class="tabular-mono rounded-sm border border-outline-variant bg-surface px-1.5 py-0.5 text-mono-sm">
												{m.label}: <strong>{m.value}</strong>
											</span>
										{/each}
									</div>
								{/if}
							</div>
						</div>
					{/each}

					{#if agentPendingPrompt}
						<div class="space-y-1.5">
							<div class="flex justify-end">
								<p class="max-w-[85%] rounded-sm bg-primary px-2.5 py-1.5 text-body-sm text-on-primary">
									{agentPendingPrompt}
								</p>
							</div>
							<div class="rounded-sm border border-outline-variant bg-surface-container-low p-gutter-sm text-body-sm text-on-surface-variant">
								{t(lang, 'common.loading')}
							</div>
						</div>
					{/if}

					{#if agentError}
						<div
							role="alert"
							class="rounded-sm border border-warning bg-warning-container p-gutter-sm text-body-sm text-on-warning-container"
						>
							{agentError}
						</div>
					{/if}
				</div>
				<form class="flex shrink-0 gap-gutter-xs border-t border-outline-variant p-gutter-sm" onsubmit={runQuickAgent}>
					<Input
						id="quick-agent-input"
						name="agentQuery"
						aria-label={t(lang, 'agent.quickPlaceholder')}
						placeholder={t(lang, 'agent.quickPlaceholder')}
						class="rounded-sm"
						bind:value={agentQuery}
					/>
					<Button type="submit" size="sm" class="min-h-10 rounded-sm" disabled={agentRunning}>
						{agentRunning ? '…' : t(lang, 'agent.askBtn')}
					</Button>
				</form>
			</aside>
		{/if}
	{/if}

	<!-- Mobile + OTP Auth Gate (active whenever Superadmin is seeded in SQLite and no session is active) -->
	{#if authStatus?.superadminConfigured && !authStatus.session}
		<div
			class="fixed inset-0 z-50 flex items-center justify-center bg-background/95 p-page-margin backdrop-blur-xs"
			role="dialog"
			aria-modal="true"
			aria-labelledby="auth-gate-title"
		>
			<div class="w-full max-w-md space-y-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg shadow-sm">
				<div class="flex items-center gap-gutter-sm">
					<img
						src={brandLogoSrc}
						alt={businessName}
						class="h-10 max-w-28 w-auto shrink-0 rounded-xs object-contain"
					/>
					<div>
						<h2 id="auth-gate-title" class="font-heading text-headline-md font-semibold text-on-surface">
							{t(lang, 'auth.signInTitle')}
						</h2>
						<p class="text-body-sm text-on-surface-variant">
							{t(lang, 'auth.signInSubtitle')}
						</p>
					</div>
				</div>

				{#if loginError}
					<div class="rounded-sm border border-error bg-error-container p-gutter-sm text-body-sm text-on-error-container" role="alert">
						{loginError}
					</div>
				{/if}

				<form class="space-y-gutter-md" onsubmit={handleOtpLogin}>
					<div class="space-y-gutter-xs">
						<Label for="auth-mobile">{t(lang, 'auth.mobileLabel')}</Label>
						<Input
							id="auth-mobile"
							type="tel"
							inputmode="tel"
							autocomplete="tel"
							placeholder={t(lang, 'auth.mobilePlaceholder')}
							class="tabular-mono rounded-sm"
							bind:value={loginMobile}
						/>
					</div>
					<div class="space-y-gutter-xs">
						<Label for="auth-otp">{t(lang, 'auth.otpLabel')}</Label>
						<Input
							id="auth-otp"
							type="password"
							inputmode="numeric"
							autocomplete="one-time-code"
							placeholder={t(lang, 'auth.otpPlaceholder')}
							class="tabular-mono rounded-sm"
							bind:value={loginOtp}
						/>
						<p class="text-label-sm text-on-surface-variant">
							{t(lang, 'auth.safeModeHint')}
						</p>
					</div>
					<Button type="submit" class="min-h-10 w-full rounded-sm" disabled={loginPending}>
						{loginPending ? t(lang, 'auth.verifying') : t(lang, 'auth.signInBtn')}
					</Button>
				</form>
			</div>
		</div>
	{/if}
	<Dialog
		open={Boolean(pendingCloseTab)}
		onOpenChange={(open) => {
			if (!open) pendingCloseTab = null;
		}}
	>
		<DialogContent class="gap-gutter-md rounded-card sm:max-w-md">
			<DialogHeader>
				<DialogTitle class="font-heading text-headline-md">Discard unsaved draft?</DialogTitle>
				<DialogDescription class="text-body-sm text-on-surface-variant">
					{pendingCloseTab ? `"${pendingCloseTab.title}"` : 'This tab'} has unsaved items. Discard
					and close?
				</DialogDescription>
			</DialogHeader>
			<div class="flex justify-end gap-gutter-sm">
				<Button
					type="button"
					variant="outline"
					class="rounded-sm"
					onclick={() => (pendingCloseTab = null)}
				>
					Keep tab
				</Button>
				<Button
					type="button"
					class="rounded-sm bg-error text-on-error hover:bg-error/90"
					onclick={() => {
						if (pendingCloseTab) finalizeCloseTab(pendingCloseTab);
					}}
				>
					Discard and close
				</Button>
			</div>
		</DialogContent>
	</Dialog>
</div>
