import { describe, expect, it } from 'vitest';
import {
	discardHeldBill,
	hasDraftContent,
	holdBillDraft,
	resumeHeldBill,
	type BillDraft,
	type HeldBill
} from '$lib/features/billing';

describe('Parallel Hold Bills', () => {
	const emptyDraft: BillDraft = {
		customerName: '',
		customerPhone: '',
		taxMode: 'intra-state',
		items: []
	};

	const draftA: BillDraft = {
		customerName: 'Sabareesh',
		customerPhone: '9876543210',
		taxMode: 'intra-state',
		items: [{ productId: 'p1', quantity: 2 }]
	};

	const draftB: BillDraft = {
		customerName: 'Karthik',
		customerPhone: '',
		taxMode: 'inter-state',
		items: [{ productId: 'p2', quantity: 5 }]
	};

	it('ignores holding an empty draft', () => {
		expect(hasDraftContent(emptyDraft)).toBe(false);
		expect(holdBillDraft([], emptyDraft)).toEqual([]);
	});

	it('holds a bill and lets a second customer enter in parallel', () => {
		const held = holdBillDraft([], draftA);
		expect(held).toHaveLength(1);
		expect(held[0].label).toBe('Sabareesh');
		expect(held[0].items).toEqual([{ productId: 'p1', quantity: 2 }]);
	});

	it('auto-parks the active draft when resuming a held bill so no work is lost', () => {
		const held1: HeldBill[] = holdBillDraft([], draftA);
		const { resumed, heldBills } = resumeHeldBill(held1, held1[0].id, draftB);
		expect(resumed?.customerName).toBe('Sabareesh');
		expect(heldBills).toHaveLength(1);
		expect(heldBills[0].customerName).toBe('Karthik');
		expect(heldBills[0].taxMode).toBe('inter-state');
	});

	it('discards a held bill cleanly', () => {
		const held = holdBillDraft([], draftA);
		expect(discardHeldBill(held, held[0].id)).toEqual([]);
	});
});
