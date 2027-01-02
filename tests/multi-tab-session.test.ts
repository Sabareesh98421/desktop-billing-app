import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '../src/lib/domain';
import type { Result } from '../src/lib/errors';

const { mockCall } = vi.hoisted(() => ({
	mockCall: vi.fn<(cmd: string, args?: unknown) => Promise<Result<unknown>>>()
}));

vi.mock('../src/lib/adapters/transport', () => ({
	transport: {
		driver: 'tauri',
		call: mockCall
	}
}));

import {
	clearActiveDraft,
	loadActiveDraft,
	saveActiveDraft,
	type BillDraft
} from '../src/lib/features/billing/hold-bills';
import { adjustStock, listProducts } from '../src/lib/features/inventory';
import { queryCache } from '../src/lib/state/cache.svelte';
import {
	MAX_TABS,
	TABS_STORAGE_KEY,
	createTabStore
} from '../src/lib/state/tabs.svelte';

function stubStorage() {
	const store = new Map<string, string>();
	const localStorage: Storage = {
		get length() {
			return store.size;
		},
		clear: () => store.clear(),
		getItem: (k: string) => store.get(k) ?? null,
		key: (i: number) => Array.from(store.keys())[i] ?? null,
		removeItem: (k: string) => {
			store.delete(k);
		},
		setItem: (k: string, v: string) => {
			store.set(k, v);
		}
	};
	vi.stubGlobal('window', { localStorage });
	return store;
}

function makeProduct(id: string, stockOnHand: number): Product {
	return {
		id,
		sku: `SKU-${id}`,
		name: `Product ${id}`,
		unit: 'pcs',
		unitPriceMinor: 10000,
		costPriceMinor: 7500,
		taxRateBps: 1800,
		stockOnHand,
		reorderLevel: 5
	};
}

describe('Multi-tab workspace session (Option A1, Issue #73)', () => {
	beforeEach(() => {
		mockCall.mockReset();
		queryCache.reset();
		stubStorage();
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('caps open tabs at MAX_TABS = 8 and reports a non-blocking notice on the 9th tab', () => {
		expect(MAX_TABS).toBe(8);
		const store = createTabStore('/dashboard');
		expect(store.tabs).toHaveLength(1);
		expect(store.activeTab.path).toBe('/dashboard');
		expect(store.notice).toBe('');

		for (let i = 2; i <= MAX_TABS; i += 1) {
			const opened = store.openTab(i % 2 === 0 ? '/billing' : '/debtors');
			expect(opened).not.toBeNull();
			expect(store.tabs).toHaveLength(i);
			expect(store.activeTabId).toBe(opened?.id);
			expect(queryCache.getActiveTabId()).toBe(opened?.id);
		}

		const ninth = store.openTab('/reports');
		expect(ninth).toBeNull();
		expect(store.tabs).toHaveLength(MAX_TABS);
		expect(store.notice).toMatch(/maximum 8 tabs/i);
	});

	it('activates neighbor when closing active tab and resets the last remaining tab to /dashboard', () => {
		const store = createTabStore('/dashboard');
		const tab1 = store.activeTab;
		const tab2 = store.openTab('/billing')!;
		const tab3 = store.openTab('/debtors')!;

		expect(store.activeTabId).toBe(tab3.id);
		const closed3 = store.closeTab(tab3.id);
		expect(closed3.closedTabId).toBe(tab3.id);
		expect(closed3.nextActiveTab.id).toBe(tab2.id);
		expect(store.activeTabId).toBe(tab2.id);
		expect(queryCache.getActiveTabId()).toBe(tab2.id);

		const closed2 = store.closeTab(tab2.id);
		expect(closed2.nextActiveTab.id).toBe(tab1.id);
		expect(store.tabs).toHaveLength(1);

		store.updateActiveTabPath('/billing');
		store.setTabDirty(tab1.id, true);
		expect(store.activeTab.path).toBe('/billing');
		expect(store.activeTab.dirty).toBe(true);

		const resetLast = store.closeTab(tab1.id);
		expect(store.tabs).toHaveLength(1);
		expect(resetLast.nextActiveTab.id).toBe(tab1.id);
		expect(resetLast.nextActiveTab.path).toBe('/dashboard');
		expect(resetLast.nextActiveTab.title).toBe('Dashboard');
		expect(resetLast.nextActiveTab.dirty).toBe(false);
	});

	it('syncs queryCache.getActiveTabId() when switching or cycling tabs', () => {
		const store = createTabStore('/dashboard');
		const tab1 = store.activeTab;
		const tab2 = store.openTab('/billing')!;
		const tab3 = store.openTab('/reports')!;

		expect(queryCache.getActiveTabId()).toBe(tab3.id);
		store.activateTab(tab1.id);
		expect(queryCache.getActiveTabId()).toBe(tab1.id);

		store.cycleTab(1);
		expect(store.activeTabId).toBe(tab2.id);
		expect(queryCache.getActiveTabId()).toBe(tab2.id);

		store.cycleTab(-1);
		expect(store.activeTabId).toBe(tab1.id);
		store.cycleTab(-1);
		expect(store.activeTabId).toBe(tab3.id);
		expect(queryCache.getActiveTabId()).toBe(tab3.id);
	});

	it('validates persisted tabs on startup and enforces MAX_TABS against tampered storage', () => {
		const rawTabs = Array.from({ length: 12 }, (_, idx) => ({
			id: `tab-saved-${idx}`,
			path: idx % 2 === 0 ? '/billing' : '/inventory/import',
			title: `Saved ${idx}`,
			dirty: idx === 1
		}));
		window.localStorage.setItem(
			TABS_STORAGE_KEY,
			JSON.stringify({ tabs: rawTabs, activeTabId: 'tab-saved-1' })
		);

		const store = createTabStore('/dashboard');
		expect(store.tabs).toHaveLength(MAX_TABS);
		expect(store.activeTabId).toBe('tab-saved-1');
		expect(store.activeTab.dirty).toBe(true);
		expect(queryCache.getActiveTabId()).toBe('tab-saved-1');
	});

	it('isolates Billing drafts across tab-1 and tab-2 and migrates legacy active-bill once', () => {
		const draft1: BillDraft = {
			customerName: 'Sabareesh',
			customerPhone: '9876543210',
			taxMode: 'intra-state',
			items: [{ productId: 'p1', quantity: 2 }]
		};
		const draft2: BillDraft = {
			customerName: 'Karthik',
			customerPhone: '9123456780',
			taxMode: 'inter-state',
			items: [{ productId: 'p2', quantity: 5 }]
		};

		saveActiveDraft(draft1, 'tab-1');
		saveActiveDraft(draft2, 'tab-2');
		expect(loadActiveDraft('tab-1')).toEqual(draft1);
		expect(loadActiveDraft('tab-2')).toEqual(draft2);

		clearActiveDraft('tab-1');
		expect(loadActiveDraft('tab-1')).toBeNull();
		expect(loadActiveDraft('tab-2')).toEqual(draft2);

		const legacyDraft: BillDraft = {
			customerName: 'Legacy Shopper',
			customerPhone: '9000000001',
			taxMode: 'none',
			items: [{ productId: 'p9', quantity: 1 }]
		};
		window.localStorage.setItem('desktop-billing:active-bill:v1', JSON.stringify(legacyDraft));

		expect(loadActiveDraft('tab-main')).toEqual(legacyDraft);
		expect(window.localStorage.getItem('desktop-billing:active-bill:v1')).toBeNull();

		clearActiveDraft('tab-main');
		expect(loadActiveDraft('tab-main')).toBeNull();
	});

	it('rejects protocol-relative paths when validating persisted tabs', () => {
		window.localStorage.setItem(
			TABS_STORAGE_KEY,
			JSON.stringify({
				tabs: [
					{ id: 'tab-bad-1', path: '//evil.example/phish', title: 'Bad 1', dirty: false },
					{ id: 'tab-bad-2', path: '//billing', title: 'Bad 2', dirty: false },
					{ id: 'tab-ok', path: '/billing', title: 'Billing Counter', dirty: false }
				],
				activeTabId: 'tab-bad-1'
			})
		);

		const store = createTabStore('/dashboard');
		expect(store.tabs.map((t) => t.id)).toEqual(['tab-ok']);
		expect(store.activeTabId).toBe('tab-ok');
		expect(store.activeTab.path).toBe('/billing');
	});

	it('clears tab-scoped drafts on confirmed dirty close for both non-last and last tabs', () => {
		const store = createTabStore('/billing');
		const tab1 = store.activeTab;
		const tab2 = store.openTab('/billing')!;

		const draft: BillDraft = {
			customerName: 'Discard Me',
			customerPhone: '9000000009',
			taxMode: 'intra-state',
			items: [{ productId: 'p1', quantity: 3 }]
		};

		saveActiveDraft(draft, tab1.id);
		saveActiveDraft(draft, tab2.id);
		store.setTabDirty(tab1.id, true);
		store.setTabDirty(tab2.id, true);

		const closed2 = store.closeTab(tab2.id);
		clearActiveDraft(closed2.closedTabId);
		expect(loadActiveDraft(tab2.id)).toBeNull();
		expect(loadActiveDraft(tab1.id)).toEqual(draft);

		const closed1 = store.closeTab(tab1.id);
		clearActiveDraft(closed1.closedTabId);
		expect(closed1.nextActiveTab.path).toBe('/dashboard');
		expect(closed1.nextActiveTab.dirty).toBe(false);
		expect(loadActiveDraft(tab1.id)).toBeNull();
	});

	it('invalidates queryCache when tab-2 mutates products so tab-1 receives fresh products', async () => {
		const store = createTabStore('/billing');
		const tab1 = store.activeTab;
		const tab2 = store.openTab('/billing')!;

		const oldList = [makeProduct('p1', 10)];
		const updatedProduct = makeProduct('p1', 7);
		const freshList = [updatedProduct];

		mockCall.mockImplementation(async (cmd) => {
			if (cmd === 'list_products') {
				return {
					ok: true,
					data: mockCall.mock.calls.some(([c]) => c === 'adjust_stock') ? freshList : oldList
				};
			}
			if (cmd === 'adjust_stock') {
				return { ok: true, data: updatedProduct };
			}
			return { ok: true, data: [] };
		});

		store.activateTab(tab1.id);
		const firstRead = await listProducts();
		expect(firstRead).toEqual({ ok: true, data: oldList });

		store.activateTab(tab2.id);
		const mutation = await adjustStock({
			productId: 'p1',
			quantityDelta: -3,
			reason: 'sale-adjustment'
		});
		expect(mutation).toEqual({ ok: true, data: updatedProduct });

		store.activateTab(tab1.id);
		const secondRead = await listProducts();
		expect(secondRead).toEqual({ ok: true, data: freshList });
		expect(
			mockCall.mock.calls.filter(([cmd]) => cmd === 'list_products')
		).toHaveLength(2);
	});
});
