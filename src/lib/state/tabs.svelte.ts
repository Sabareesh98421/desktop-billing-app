import { normalizePath, resolveRouteMeta } from '../components/navigation';
import { queryCache } from './cache.svelte';
import { loadValidatedState, saveValidatedState } from './persist';

export const MAX_TABS = 8;
export const TABS_STORAGE_KEY = 'desktop-billing:state:v1:tabs';

const DEFAULT_TAB_ID = 'tab-main';
const DEFAULT_TAB_PATH = '/dashboard';
const MAX_TABS_NOTICE = 'Maximum 8 tabs open — close a tab first.';

export interface WorkspaceTab {
	readonly id: string;
	readonly path: string;
	readonly title: string;
	readonly dirty: boolean;
}

interface PersistedTabsState {
	tabs: WorkspaceTab[];
	activeTabId: string;
}

function makeTab(id: string, path: string, title?: string, dirty = false): WorkspaceTab {
	const cleanPath = normalizePath(path);
	return { id, path: cleanPath, title: title?.trim() || resolveRouteMeta(cleanPath).title, dirty };
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validatePersistedTabs(raw: unknown): PersistedTabsState | null {
	if (!isRecord(raw) || !Array.isArray(raw.tabs)) return null;
	const seen = new Set<string>();
	const valid: WorkspaceTab[] = [];
	for (const entry of raw.tabs) {
		if (!isRecord(entry)) continue;
		const id = typeof entry.id === 'string' ? entry.id.trim() : '';
		const path = typeof entry.path === 'string' ? entry.path.trim() : '';
		if (!id || !path.startsWith('/') || path.startsWith('//') || seen.has(id)) continue;
		seen.add(id);
		valid.push(makeTab(id, path, typeof entry.title === 'string' ? entry.title : undefined, Boolean(entry.dirty)));
		if (valid.length >= MAX_TABS) break;
	}
	if (valid.length === 0) return null;
	const req = typeof raw.activeTabId === 'string' ? raw.activeTabId.trim() : '';
	return { tabs: valid, activeTabId: seen.has(req) ? req : valid[0].id };
}

export function createTabStore(initialPath = DEFAULT_TAB_PATH) {
	const fallback: PersistedTabsState = { tabs: [makeTab(DEFAULT_TAB_ID, initialPath)], activeTabId: DEFAULT_TAB_ID };
	const initial = loadValidatedState<PersistedTabsState>(TABS_STORAGE_KEY, validatePersistedTabs, fallback);

	let tabs = $state<WorkspaceTab[]>(initial.tabs);
	let activeTabId = $state<string>(initial.activeTabId);
	let notice = $state('');
	queryCache.setActiveTabId(initial.activeTabId);

	const persist = () => saveValidatedState<PersistedTabsState>(TABS_STORAGE_KEY, { tabs, activeTabId });
	const getActiveTab = () => tabs.find((t) => t.id === activeTabId) ?? tabs[0];

	function openTab(path: string, title?: string): WorkspaceTab | null {
		if (tabs.length >= MAX_TABS) {
			notice = MAX_TABS_NOTICE;
			return null;
		}
		const tab = makeTab(`tab-${crypto.randomUUID().slice(0, 8)}`, path, title, false);
		tabs = [...tabs, tab];
		activeTabId = tab.id;
		notice = '';
		queryCache.setActiveTabId(tab.id);
		persist();
		return tab;
	}

	function activateTab(tabId: string): WorkspaceTab | null {
		const target = tabs.find((t) => t.id === tabId);
		if (!target) return null;
		activeTabId = target.id;
		notice = '';
		queryCache.setActiveTabId(target.id);
		persist();
		return target;
	}

	function updateActiveTabPath(path: string): void {
		const cleanPath = normalizePath(path);
		const title = resolveRouteMeta(cleanPath).title;
		const current = getActiveTab();
		if (current.path === cleanPath && current.title === title) return;
		tabs = tabs.map((t) => (t.id === current.id ? { ...t, path: cleanPath, title } : t));
		persist();
	}

	function setTabDirty(tabId: string, dirty: boolean): void {
		const target = tabs.find((t) => t.id === tabId);
		if (!target || target.dirty === dirty) return;
		tabs = tabs.map((t) => (t.id === tabId ? { ...t, dirty } : t));
		persist();
	}

	function closeTab(tabId: string): { nextActiveTab: WorkspaceTab; closedTabId: string } {
		const idx = tabs.findIndex((t) => t.id === tabId);
		if (idx === -1) return { nextActiveTab: getActiveTab(), closedTabId: tabId };
		notice = '';
		if (tabs.length === 1) {
			const resetTab = makeTab(tabs[0].id, DEFAULT_TAB_PATH);
			tabs = [resetTab];
			activeTabId = resetTab.id;
			queryCache.setActiveTabId(resetTab.id);
			persist();
			return { nextActiveTab: resetTab, closedTabId: tabId };
		}
		const remaining = tabs.filter((t) => t.id !== tabId);
		tabs = remaining;
		if (activeTabId === tabId) {
			activeTabId = remaining[Math.min(idx, remaining.length - 1)].id;
			queryCache.setActiveTabId(activeTabId);
		}
		persist();
		return { nextActiveTab: getActiveTab(), closedTabId: tabId };
	}

	function cycleTab(delta: 1 | -1): WorkspaceTab {
		if (tabs.length <= 1) return getActiveTab();
		const idx = tabs.findIndex((t) => t.id === activeTabId);
		return activateTab(tabs[(idx + delta + tabs.length) % tabs.length].id) ?? getActiveTab();
	}

	return {
		get tabs(): readonly WorkspaceTab[] { return tabs; },
		get activeTabId(): string { return activeTabId; },
		get activeTab(): WorkspaceTab { return getActiveTab(); },
		get notice(): string { return notice; },
		openTab,
		activateTab,
		updateActiveTabPath,
		setTabDirty,
		closeTab,
		cycleTab,
		clearNotice: () => { notice = ''; }
	};
}

export const tabStore = createTabStore();
