import type { InvoiceTaxMode } from '../../domain';
import { trySync } from '../../errors';

const STORAGE_KEY = 'desktop-billing:held-bills:v1';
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

export function loadHeldBills(): HeldBill[] {
	if (typeof window === 'undefined') return [];
	const parsed = trySync(() => {
		const raw = window.localStorage.getItem(STORAGE_KEY);
		if (!raw) return [] as HeldBill[];
		const data = JSON.parse(raw);
		if (!Array.isArray(data)) return [] as HeldBill[];
		return data.filter(
			(b): b is HeldBill =>
				typeof b === 'object' &&
				b !== null &&
				typeof b.id === 'string' &&
				typeof b.label === 'string' &&
				Array.isArray(b.items)
		);
	});
	return parsed.ok ? parsed.data.slice(0, MAX_HELD_BILLS) : [];
}

export function saveHeldBills(bills: HeldBill[]): void {
	if (typeof window === 'undefined') return;
	trySync(() => {
		window.localStorage.setItem(STORAGE_KEY, JSON.stringify(bills.slice(0, MAX_HELD_BILLS)));
	});
}
