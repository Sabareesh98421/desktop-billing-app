import { describe, expect, it } from 'vitest';
import type { Party } from '../src/lib/domain';
import {
	filterCustomerSuggestions,
	resolveCustomerMatch
} from '../src/lib/features/billing/customer-match';

const sampleParties: Party[] = [
	{
		id: 'p-1',
		name: 'Karthik Medicals',
		partyType: 'customer',
		contact: '98765 43210',
		openingBalanceMinor: 0,
		createdAt: '2026-12-01T10:00:00Z'
	},
	{
		id: 'p-2',
		name: 'Walk-in customer',
		partyType: 'customer',
		contact: '',
		openingBalanceMinor: 0,
		createdAt: '2026-12-01T10:00:00Z'
	},
	{
		id: 'p-3',
		name: 'Apollo Wholesale',
		partyType: 'supplier',
		contact: '9000011111',
		openingBalanceMinor: 0,
		createdAt: '2026-12-01T10:00:00Z'
	}
];

describe('resolveCustomerMatch', () => {
	it('returns empty when name is blank', () => {
		expect(resolveCustomerMatch(sampleParties, '   ', '9876543210')).toEqual({ kind: 'empty' });
	});

	it('matches existing customer when both name and phone match (including +91 prefix/spaces)', () => {
		const res = resolveCustomerMatch(sampleParties, '  karthik  medicals ', '+91 98765-43210');
		expect(res.kind).toBe('existing');
		if (res.kind === 'existing') expect(res.party.id).toBe('p-1');
	});

	it('ignores supplier-only parties during customer matching and suggestions', () => {
		const res = resolveCustomerMatch(sampleParties, 'Apollo Wholesale', '9000011111');
		expect(res.kind).toBe('new');
		expect(filterCustomerSuggestions(sampleParties, 'Apollo', '')).toEqual([]);
	});

	it('treats same name with different phone as a NEW customer', () => {
		const res = resolveCustomerMatch(sampleParties, 'Karthik Medicals', '9999988888');
		expect(res).toEqual({
			kind: 'new',
			name: 'Karthik Medicals',
			contact: '9999988888',
			reason: 'phone-mismatch'
		});
	});

	it('treats same name with blank phone when existing has a phone as a NEW customer', () => {
		const res = resolveCustomerMatch(sampleParties, 'Karthik Medicals', '');
		expect(res).toEqual({
			kind: 'new',
			name: 'Karthik Medicals',
			contact: '',
			reason: 'phone-mismatch'
		});
	});

	it('treats unmatched name even with matching phone as a NEW customer', () => {
		const res = resolveCustomerMatch(sampleParties, 'Suresh Traders', '9876543210');
		expect(res).toEqual({
			kind: 'new',
			name: 'Suresh Traders',
			contact: '9876543210',
			reason: 'new-name'
		});
	});

	it('filters customer suggestions by name and phone', () => {
		expect(filterCustomerSuggestions(sampleParties, 'karthik', '').map((p) => p.id)).toEqual([
			'p-1'
		]);
		expect(filterCustomerSuggestions(sampleParties, '', '43210').map((p) => p.id)).toEqual(['p-1']);
	});
});
