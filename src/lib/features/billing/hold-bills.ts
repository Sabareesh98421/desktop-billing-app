import type { InvoiceTaxMode } from '../../domain';
import {
	loadValidatedState,
	removeValidatedState,
	saveValidatedState
} from '../../state/persist';

const STORAGE_KEY = 'desktop-billing:held-bills:v1';
const ACTIVE_DRAFT_KEY = 'desktop-billing:active-bill:v1';
const DEFAULT_TAB_ID = 'tab-main';
const MAX_HELD_BILLS = 12;

export interface HeldBillItem {
	productId: string;
	quantity: number;
}

export interface BillDraft {
	customerName: string;
	customerPhone: string;
	taxMode: InvoiceTaxMode;
	items: HeldBillItem[];
}

export interface HeldBill extends BillDraft {
	id: string;
	label: string;
	heldAt: string;
}

export function hasDraftContent(draft: BillDraft): boolean {
	return (
		draft.items.length > 0 ||
		draft.customerName.trim().length > 0 ||
		draft.customerPhone.trim().length > 0
	);
}

export function holdBillDraft(bills: HeldBill[], draft: BillDraft, now = new Date()): HeldBill[] {
	if (!hasDraftContent(draft)) return bills;
	const trimmedName = draft.customerName.trim();
	const nextNum = bills.length + 1;
	const entry: HeldBill = {
		id: crypto.randomUUID(),
		label: trimmedName || `Hold #${nextNum}`,
		customerName: draft.customerName,
		customerPhone: draft.customerPhone,
		taxMode: draft.taxMode,
		items: draft.items.map((item) => ({ ...item })),
		heldAt: now.toISOString()
	};
	return [entry, ...bills].slice(0, MAX_HELD_BILLS);
}

export function resumeHeldBill(
	bills: HeldBill[],
	targetId: string,
	currentDraft: BillDraft,
	now = new Date()
): { resumed: HeldBill | null; heldBills: HeldBill[] } {
	const target = bills.find((b) => b.id === targetId) ?? null;
	if (!target) return { resumed: null, heldBills: bills };
	let remaining = bills.filter((b) => b.id !== targetId);
	if (hasDraftContent(currentDraft)) {
		remaining = holdBillDraft(remaining, currentDraft, now);
	}
	return { resumed: target, heldBills: remaining };
}

export function discardHeldBill(bills: HeldBill[], targetId: string): HeldBill[] {
	return bills.filter((b) => b.id !== targetId);
}

function activeDraftKeyForTab(tabId?: string): string {
	const clean = (tabId ?? '').trim() || DEFAULT_TAB_ID;
	return `${ACTIVE_DRAFT_KEY}:${clean}`;
}

function parseHeldBills(raw: unknown): HeldBill[] | null {
	if (!Array.isArray(raw)) return null;
	return raw
		.filter(
			(b): b is HeldBill =>
				typeof b === 'object' &&
				b !== null &&
				typeof b.id === 'string' &&
				typeof b.label === 'string' &&
				Array.isArray(b.items)
		)
		.slice(0, MAX_HELD_BILLS);
}

function parseBillDraft(raw: unknown): BillDraft | null {
	if (typeof raw !== 'object' || raw === null || !Array.isArray((raw as BillDraft).items)) {
		return null;
	}
	const data = raw as Partial<BillDraft> & { items: unknown[] };
	const taxMode =
		data.taxMode === 'inter-state' || data.taxMode === 'none' ? data.taxMode : 'intra-state';
	return {
		customerName: typeof data.customerName === 'string' ? data.customerName : '',
		customerPhone: typeof data.customerPhone === 'string' ? data.customerPhone : '',
		taxMode,
		items: data.items.filter(
			(i): i is HeldBillItem =>
				typeof i === 'object' &&
				i !== null &&
				typeof (i as HeldBillItem).productId === 'string' &&
				typeof (i as HeldBillItem).quantity === 'number' &&
				(i as HeldBillItem).quantity > 0
		)
	};
}

export function loadHeldBills(): HeldBill[] {
	return loadValidatedState<HeldBill[]>(STORAGE_KEY, parseHeldBills, []);
}

export function saveHeldBills(bills: HeldBill[]): void {
	saveValidatedState(STORAGE_KEY, bills.slice(0, MAX_HELD_BILLS));
}

export function loadActiveDraft(tabId?: string): BillDraft | null {
	const cleanTabId = (tabId ?? '').trim() || DEFAULT_TAB_ID;
	const key = activeDraftKeyForTab(cleanTabId);
	const scoped = loadValidatedState<BillDraft | null>(key, parseBillDraft, null);
	if (scoped !== null) return scoped;
	if (cleanTabId !== DEFAULT_TAB_ID) return null;
	// One-time migration from pre-multi-tab global draft key so unsaved bills survive upgrades.
	const legacy = loadValidatedState<BillDraft | null>(ACTIVE_DRAFT_KEY, parseBillDraft, null);
	if (legacy !== null) {
		saveValidatedState(key, legacy);
		removeValidatedState(ACTIVE_DRAFT_KEY);
	}
	return legacy;
}

export function saveActiveDraft(draft: BillDraft, tabId?: string): void {
	const key = activeDraftKeyForTab(tabId);
	if (!hasDraftContent(draft)) {
		removeValidatedState(key);
		return;
	}
	saveValidatedState(key, draft);
}

export function clearActiveDraft(tabId?: string): void {
	const cleanTabId = (tabId ?? '').trim() || DEFAULT_TAB_ID;
	removeValidatedState(activeDraftKeyForTab(cleanTabId));
	if (cleanTabId === DEFAULT_TAB_ID) {
		removeValidatedState(ACTIVE_DRAFT_KEY);
	}
}
