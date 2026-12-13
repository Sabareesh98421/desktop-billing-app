import type { Party } from '../../domain';

export function normalizeCustomerName(raw: string): string {
	return raw.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function normalizeCustomerPhone(raw: string): string {
	const cleaned = raw.trim().replace(/[\s().\-\u2010-\u2015\u200e\u200f]+/g, '');
	const indianMobile = cleaned.match(/^(?:\+?91|0)(\d{10})$/);
	return indianMobile ? indianMobile[1] : cleaned;
}

function isBillableCustomer(party: Party): boolean {
	return party.partyType !== 'supplier';
}

export type CustomerMatchResult =
	| { kind: 'empty' }
	| { kind: 'existing'; party: Party }
	| { kind: 'new'; name: string; contact: string; reason: 'new-name' | 'phone-mismatch' };

/**
 * Resolves typed customer Name + Phone against existing billable customers:
 * - Both name and phone match -> existing customer
 * - Name does not match -> new customer
 * - Name matches but phone does not match -> new customer
 */
export function resolveCustomerMatch(
	parties: Party[],
	rawName: string,
	rawPhone: string
): CustomerMatchResult {
	const name = rawName.trim().replace(/\s+/g, ' ');
	const contact = rawPhone.trim();
	if (!name) return { kind: 'empty' };

	const normName = normalizeCustomerName(name);
	const normPhone = normalizeCustomerPhone(contact);
	const customers = parties.filter(isBillableCustomer);

	const exact = customers.find(
		(p) =>
			normalizeCustomerName(p.name) === normName &&
			normalizeCustomerPhone(p.contact) === normPhone
	);
	if (exact) return { kind: 'existing', party: exact };

	const nameMatches = customers.some((p) => normalizeCustomerName(p.name) === normName);
	return {
		kind: 'new',
		name,
		contact,
		reason: nameMatches ? 'phone-mismatch' : 'new-name'
	};
}

export function filterCustomerSuggestions(
	parties: Party[],
	rawName: string,
	rawPhone: string
): Party[] {
	const nameQ = normalizeCustomerName(rawName);
	const phoneQ = normalizeCustomerPhone(rawPhone);
	return parties
		.filter((p) => {
			if (!isBillableCustomer(p)) return false;
			if (!nameQ && !phoneQ) return true;
			const pName = normalizeCustomerName(p.name);
			const pPhone = normalizeCustomerPhone(p.contact);
			const nameOk = !nameQ || pName.includes(nameQ);
			const phoneOk = !phoneQ || pPhone.includes(phoneQ);
			return nameOk && phoneOk;
		})
		.slice(0, 6);
}
