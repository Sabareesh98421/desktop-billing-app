import { describe, expect, it } from 'vitest';
import type { Invoice, Party, Product } from '../src/lib/domain';
import { buildGlobalSearchItems } from '../src/lib/components/global-search';

const products: Product[] = [
	{
		id: 'p1',
		sku: 'ELC-W15',
		name: 'Copper Wire 1.5sqmm',
		unit: 'coil',
		unitPriceMinor: 150_000,
		costPriceMinor: 0,
		taxRateBps: 1_800,
		reorderLevel: 5,
		stockOnHand: 8
	},
	{
		id: 'p2',
		sku: 'PLM-P25',
		name: 'CPVC Pipe 25mm',
		unit: 'ft',
		unitPriceMinor: 8_500,
		costPriceMinor: 0,
		taxRateBps: 1_800,
		reorderLevel: 10,
		stockOnHand: 0
	}
];

const invoices: Invoice[] = [
	{
		id: 'inv-abcdef12',
		displayNumber: 'INV-2026-0042',
		partyId: 'party-1',
		partyName: 'Murugan Builders',
		lines: [],
		subtotalMinor: 100_000,
		taxTotalMinor: 18_000,
		grandTotalMinor: 118_000,
		status: 'posted',
		reversalOfId: null,
		createdAt: '2026-12-27T10:00:00Z'
	}
];

const parties: Party[] = [
	{
		id: 'party-1',
		name: 'Murugan Builders',
		partyType: 'customer',
		contact: '9876543210',
		openingBalanceMinor: 0,
		createdAt: '2026-12-01T10:00:00Z'
	},
	{
		id: 'party-2',
		name: 'Finolex Agency',
		partyType: 'supplier',
		contact: '9000011111',
		openingBalanceMinor: 0,
		createdAt: '2026-12-01T10:00:00Z'
	}
];

const screens = [
	{ label: 'Inventory', href: '/' },
	{ label: 'Billing Counter', href: '/billing' },
	{ label: 'Reports', href: '/reports' }
];

describe('Global Search listing & instant matching (Issue #36)', () => {
	it('returns quick screen links immediately when query is empty', () => {
		const res = buildGlobalSearchItems('', products, invoices, parties, screens);
		expect(res.map((r) => r.href)).toEqual(['/', '/billing', '/reports']);
	});

	it('matches products by SKU/name and links directly to filtered inventory query', () => {
		const res = buildGlobalSearchItems('copper', products, invoices, parties, screens);
		expect(res).toHaveLength(1);
		expect(res[0].group).toBe('products');
		expect(res[0].href).toBe('/?q=ELC-W15');
		expect(res[0].metaTone).toBe('success');
	});

	it('matches invoices by displayNumber, parties by phone/name, and routes suppliers to /creditors', () => {
		const invMatch = buildGlobalSearchItems('INV-2026-0042', products, invoices, parties, screens);
		expect(invMatch.some((i) => i.group === 'invoices' && i.href === '/billing')).toBe(true);

		const supMatch = buildGlobalSearchItems('9000011111', products, invoices, parties, screens);
		expect(supMatch.some((i) => i.group === 'parties' && i.href === '/creditors')).toBe(true);
	});
});
