import type { Invoice, Party, Product } from '$lib/domain';
import { formatInvoiceNumber } from '$lib/features/billing';
import { formatMinorUnits } from '$lib/features/inventory';

export interface SearchScreenLink {
	label: string;
	href: string;
}

export interface GlobalSearchItem {
	id: string;
	group: 'products' | 'invoices' | 'parties' | 'screens';
	title: string;
	subtitle: string;
	meta?: string;
	metaTone?: 'success' | 'error' | 'muted';
	href: string;
}

/**
 * Pure, synchronous global search matcher across Products, Invoices, Parties, and Screens.
 * Keeps typing instant (zero waiting for async IPC per keystroke).
 */
export function buildGlobalSearchItems(
	rawQuery: string,
	products: Product[],
	invoices: Invoice[],
	parties: Party[],
	screens: SearchScreenLink[]
): GlobalSearchItem[] {
	const q = rawQuery.trim().toLowerCase();
	if (!q) {
		return screens.slice(0, 6).map((s) => ({
			id: `screen:${s.href}`,
			group: 'screens',
			title: s.label,
			subtitle: 'Screen',
			href: s.href
		}));
	}

	const items: GlobalSearchItem[] = [];

	const matchedProducts = products
		.filter(
			(p) =>
				!p.deletedAt &&
				(p.sku.toLowerCase().includes(q) ||
					p.name.toLowerCase().includes(q) ||
					p.unit.toLowerCase().includes(q))
		)
		.sort((a, b) => {
			const aExact = a.sku.toLowerCase() === q ? 0 : 1;
			const bExact = b.sku.toLowerCase() === q ? 0 : 1;
			return aExact - bExact;
		})
		.slice(0, 5);

	for (const p of matchedProducts) {
		items.push({
			id: `product:${p.id}`,
			group: 'products',
			title: `${p.sku} — ${p.name}`,
			subtitle: `₹${formatMinorUnits(p.unitPriceMinor)} / ${p.unit}`,
			meta: `${p.stockOnHand} in stock`,
			metaTone: p.stockOnHand > 0 ? 'success' : 'error',
			href: `/?q=${encodeURIComponent(p.sku)}`
		});
	}

	const matchedInvoices = invoices
		.filter((inv) => {
			if (inv.deletedAt) return false;
			const billNo = formatInvoiceNumber(inv).toLowerCase();
			return (
				billNo.includes(q) ||
				inv.partyName.toLowerCase().includes(q) ||
				inv.id.toLowerCase().includes(q)
			);
		})
		.slice(0, 4);

	for (const inv of matchedInvoices) {
		items.push({
			id: `invoice:${inv.id}`,
			group: 'invoices',
			title: `${formatInvoiceNumber(inv)} — ${inv.partyName}`,
			subtitle: inv.status.toUpperCase(),
			meta: `₹${formatMinorUnits(inv.grandTotalMinor)}`,
			metaTone: 'muted',
			href: '/billing'
		});
	}

	const matchedParties = parties
		.filter(
			(party) =>
				!party.deletedAt &&
				(party.name.toLowerCase().includes(q) || party.contact.toLowerCase().includes(q))
		)
		.slice(0, 4);

	for (const party of matchedParties) {
		const target =
			party.partyType === 'supplier'
				? '/creditors'
				: party.partyType === 'customer'
					? '/debtors'
					: '/parties';
		items.push({
			id: `party:${party.id}`,
			group: 'parties',
			title: party.name,
			subtitle: party.contact || party.partyType,
			meta: party.partyType.toUpperCase(),
			metaTone: 'muted',
			href: target
		});
	}

	const matchedScreens = screens
		.filter((s) => s.label.toLowerCase().includes(q) || s.href.toLowerCase().includes(q))
		.slice(0, 4);

	for (const s of matchedScreens) {
		items.push({
			id: `screen:${s.href}`,
			group: 'screens',
			title: s.label,
			subtitle: 'Screen',
			href: s.href
		});
	}

	return items;
}
