import type { Invoice, Product } from '$lib/domain';
import { getStockStatus } from '$lib/features/inventory';

export interface DailySalesPoint {
	label: string;
	dateKey: string;
	taxableMinor: number;
	taxMinor: number;
	grandTotalMinor: number;
	billCount: number;
	heightPct: number;
}

export interface TopSkuBar {
	id: string;
	sku: string;
	name: string;
	stockOnHand: number;
	unit: string;
	stockValueMinor: number;
	status: 'OK' | 'Low' | 'Out';
	widthPct: number;
}

export interface ReportsAnalytics {
	totalSkus: number;
	totalUnits: number;
	stockValueMinor: number;
	okCount: number;
	lowCount: number;
	outCount: number;
	netInvoiceCount: number;
	reversedCount: number;
	taxableSalesMinor: number;
	taxCollectedMinor: number;
	grandSalesMinor: number;
	dailySales: DailySalesPoint[];
	topSkus: TopSkuBar[];
}

function localDateKey(d: Date): string {
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, '0');
	const day = String(d.getDate()).padStart(2, '0');
	return `${y}-${m}-${day}`;
}

export function computeReportsAnalytics(
	rawProducts: Product[],
	rawInvoices: Invoice[],
	now: Date = new Date()
): ReportsAnalytics {
	const products = rawProducts.filter((p) => !p.deletedAt);
	const invoices = rawInvoices.filter((inv) => !inv.deletedAt);

	const reversedIds = new Set(
		invoices.map((i) => i.reversalOfId).filter((id): id is string => Boolean(id))
	);
	const netInvoices = invoices.filter(
		(inv) => inv.status === 'posted' && !inv.reversalOfId && !reversedIds.has(inv.id)
	);

	let taxableSalesMinor = 0;
	let taxCollectedMinor = 0;
	let grandSalesMinor = 0;
	const byDay = new Map<string, { taxable: number; tax: number; total: number; count: number }>();

	for (const inv of netInvoices) {
		taxableSalesMinor += inv.subtotalMinor;
		taxCollectedMinor += inv.taxTotalMinor;
		grandSalesMinor += inv.grandTotalMinor;
		const parsed = new Date(inv.createdAt);
		if (!Number.isNaN(parsed.getTime())) {
			const key = localDateKey(parsed);
			const prev = byDay.get(key) ?? { taxable: 0, tax: 0, total: 0, count: 0 };
			prev.taxable += inv.subtotalMinor;
			prev.tax += inv.taxTotalMinor;
			prev.total += inv.grandTotalMinor;
			prev.count += 1;
			byDay.set(key, prev);
		}
	}

	const dayFormatter = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric' });
	const rawDays = Array.from({ length: 7 }, (_, i) => {
		const d = new Date(now);
		d.setDate(now.getDate() - (6 - i));
		const key = localDateKey(d);
		const bucket = byDay.get(key) ?? { taxable: 0, tax: 0, total: 0, count: 0 };
		return {
			label: dayFormatter.format(d),
			dateKey: key,
			taxableMinor: bucket.taxable,
			taxMinor: bucket.tax,
			grandTotalMinor: bucket.total,
			billCount: bucket.count
		};
	});

	const maxDayTotal = Math.max(1, ...rawDays.map((d) => d.grandTotalMinor));
	const dailySales: DailySalesPoint[] = rawDays.map((d) => ({
		...d,
		heightPct: d.grandTotalMinor > 0 ? Math.max(8, Math.round((d.grandTotalMinor / maxDayTotal) * 100)) : 0
	}));

	const sortedSkus = [...products]
		.map((p) => ({
			id: p.id,
			sku: p.sku,
			name: p.name,
			stockOnHand: p.stockOnHand,
			unit: p.unit,
			stockValueMinor: p.stockOnHand * p.unitPriceMinor,
			status: getStockStatus(p)
		}))
		.sort((a, b) => b.stockValueMinor - a.stockValueMinor)
		.slice(0, 6);

	const maxSkuVal = Math.max(1, ...sortedSkus.map((s) => s.stockValueMinor));
	const topSkus: TopSkuBar[] = sortedSkus.map((s) => ({
		...s,
		widthPct: s.stockValueMinor > 0 ? Math.max(6, Math.round((s.stockValueMinor / maxSkuVal) * 100)) : 0
	}));

	let okCount = 0;
	let lowCount = 0;
	let outCount = 0;
	for (const p of products) {
		const st = getStockStatus(p);
		if (st === 'OK') okCount++;
		else if (st === 'Low') lowCount++;
		else outCount++;
	}

	return {
		totalSkus: products.length,
		totalUnits: products.reduce((s, p) => s + p.stockOnHand, 0),
		stockValueMinor: products.reduce((s, p) => s + p.stockOnHand * p.unitPriceMinor, 0),
		okCount,
		lowCount,
		outCount,
		netInvoiceCount: netInvoices.length,
		reversedCount: reversedIds.size,
		taxableSalesMinor,
		taxCollectedMinor,
		grandSalesMinor,
		dailySales,
		topSkus
	};
}
