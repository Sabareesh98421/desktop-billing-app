import type { Edge, Node } from '@xyflow/svelte';
import type { Invoice, Product } from '$lib/domain';
import { formatMinorUnits, getStockStatus } from '$lib/features/inventory';
import type { AppLanguage } from '$lib/features/settings';

export type ReportGraphMode = 'business-flow' | 'inventory-flow';

export interface MetricNodeData extends Record<string, unknown> {
	title: string;
	value: string;
	subtitle: string;
	tone: 'primary' | 'success' | 'warning' | 'error' | 'neutral';
}

export type BillingFlowNode = Node<MetricNodeData, 'metric'>;

export interface ReportsSummary {
	totalSkus: number;
	totalUnits: number;
	stockValueMinor: number;
	lowCount: number;
	outCount: number;
	netInvoiceCount: number;
	reversedCount: number;
	taxableSalesMinor: number;
	taxCollectedMinor: number;
	grandSalesMinor: number;
	topCustomerName: string;
	topCustomerMinor: number;
}

export function computeReportsSummary(products: Product[], invoices: Invoice[]): ReportsSummary {
	const reversedIds = new Set(
		invoices.map((i) => i.reversalOfId).filter((id): id is string => Boolean(id))
	);
	const netInvoices = invoices.filter(
		(inv) => inv.status === 'posted' && !inv.reversalOfId && !reversedIds.has(inv.id)
	);

	const customerTotals = new Map<string, number>();
	let taxableSalesMinor = 0;
	let taxCollectedMinor = 0;
	let grandSalesMinor = 0;

	for (const inv of netInvoices) {
		taxableSalesMinor += inv.subtotalMinor;
		taxCollectedMinor += inv.taxTotalMinor;
		grandSalesMinor += inv.grandTotalMinor;
		customerTotals.set(inv.partyName, (customerTotals.get(inv.partyName) ?? 0) + inv.grandTotalMinor);
	}

	let topCustomerName = '—';
	let topCustomerMinor = 0;
	for (const [name, total] of customerTotals.entries()) {
		if (total > topCustomerMinor) {
			topCustomerName = name;
			topCustomerMinor = total;
		}
	}

	return {
		totalSkus: products.length,
		totalUnits: products.reduce((s, p) => s + p.stockOnHand, 0),
		stockValueMinor: products.reduce((s, p) => s + p.stockOnHand * p.unitPriceMinor, 0),
		lowCount: products.filter((p) => getStockStatus(p) === 'Low').length,
		outCount: products.filter((p) => getStockStatus(p) === 'Out').length,
		netInvoiceCount: netInvoices.length,
		reversedCount: reversedIds.size,
		taxableSalesMinor,
		taxCollectedMinor,
		grandSalesMinor,
		topCustomerName,
		topCustomerMinor
	};
}

function lbl(lang: AppLanguage, en: string, ta: string): string {
	return lang === 'ta' ? ta : en;
}

export function buildBillingFlowGraph(
	mode: ReportGraphMode,
	products: Product[],
	invoices: Invoice[],
	lang: AppLanguage = 'en'
): { nodes: BillingFlowNode[]; edges: Edge[]; summary: ReportsSummary } {
	const summary = computeReportsSummary(products, invoices);

	if (mode === 'inventory-flow') {
		const topProducts = [...products]
			.sort((a, b) => b.stockOnHand * b.unitPriceMinor - a.stockOnHand * a.unitPriceMinor)
			.slice(0, 6);

		const nodes: BillingFlowNode[] = [
			{
				id: 'inv-root',
				type: 'metric',
				position: { x: 20, y: 150 },
				data: {
					title: lbl(lang, 'Store Inventory', 'கடை சரக்கு இருப்பு'),
					value: `₹${formatMinorUnits(summary.stockValueMinor)}`,
					subtitle: `${summary.totalSkus} SKUs · ${summary.totalUnits} ${lbl(lang, 'units', 'அலகுகள்')}`,
					tone: 'primary'
				}
			}
		];

		const edges: Edge[] = [];
		topProducts.forEach((p, idx) => {
			const st = getStockStatus(p);
			const col = idx < 3 ? 0 : 1;
			const row = idx % 3;
			const nodeId = `sku-${p.id}`;
			nodes.push({
				id: nodeId,
				type: 'metric',
				position: { x: 330 + col * 280, y: 20 + row * 135 },
				data: {
					title: p.name,
					value: `₹${formatMinorUnits(p.stockOnHand * p.unitPriceMinor)}`,
					subtitle: `${p.sku} · ${p.stockOnHand} ${p.unit} (${st})`,
					tone: st === 'Out' ? 'error' : st === 'Low' ? 'warning' : 'success'
				}
			});
			edges.push({
				id: `e-root-${nodeId}`,
				source: 'inv-root',
				target: nodeId,
				animated: st !== 'OK',
				label: `${p.stockOnHand} ${p.unit}`
			});
		});

		return { nodes, edges, summary };
	}

	const nodes: BillingFlowNode[] = [
		{
			id: 'inventory',
			type: 'metric',
			position: { x: 20, y: 130 },
			data: {
				title: lbl(lang, 'Inventory Stock', 'சரக்கு இருப்பு'),
				value: `₹${formatMinorUnits(summary.stockValueMinor)}`,
				subtitle: `${summary.totalSkus} SKUs · ${summary.totalUnits} ${lbl(lang, 'units', 'அலகுகள்')}`,
				tone: 'primary'
			}
		},
		{
			id: 'billing',
			type: 'metric',
			position: { x: 310, y: 60 },
			data: {
				title: lbl(lang, 'Billing Counter', 'பில்லிங் கவுண்டர்'),
				value: `₹${formatMinorUnits(summary.grandSalesMinor)}`,
				subtitle: `${summary.netInvoiceCount} ${lbl(lang, 'posted', 'பதிவானவை')} · ${summary.reversedCount} ${lbl(lang, 'reversed', 'ரத்து')}`,
				tone: 'success'
			}
		},
		{
			id: 'reorder',
			type: 'metric',
			position: { x: 310, y: 220 },
			data: {
				title: lbl(lang, 'Reorder Alerts', 'மறு-ஆர்டர் எச்சரிக்கை'),
				value: `${summary.lowCount + summary.outCount} SKUs`,
				subtitle: `${summary.lowCount} ${lbl(lang, 'Low', 'குறைவு')} · ${summary.outCount} ${lbl(lang, 'Out', 'இல்லை')}`,
				tone: summary.outCount > 0 ? 'error' : summary.lowCount > 0 ? 'warning' : 'success'
			}
		},
		{
			id: 'taxable',
			type: 'metric',
			position: { x: 610, y: 10 },
			data: {
				title: lbl(lang, 'Taxable Revenue', 'வரிக்குட்பட்ட விற்பனை'),
				value: `₹${formatMinorUnits(summary.taxableSalesMinor)}`,
				subtitle: lbl(lang, 'Net excluding GST', 'GST நீக்கிய நிகர தொகை'),
				tone: 'neutral'
			}
		},
		{
			id: 'gst',
			type: 'metric',
			position: { x: 610, y: 135 },
			data: {
				title: lbl(lang, 'GST Collected', 'வசூலான GST'),
				value: `₹${formatMinorUnits(summary.taxCollectedMinor)}`,
				subtitle: lbl(lang, 'SGST + CGST + IGST', 'SGST + CGST + IGST'),
				tone: 'primary'
			}
		},
		{
			id: 'customer',
			type: 'metric',
			position: { x: 610, y: 260 },
			data: {
				title: lbl(lang, 'Top Customer', 'முதன்மை வாடிக்கையாளர்'),
				value: summary.topCustomerName,
				subtitle: `₹${formatMinorUnits(summary.topCustomerMinor)}`,
				tone: 'success'
			}
		}
	];

	const edges: Edge[] = [
		{
			id: 'e-inv-bill',
			source: 'inventory',
			target: 'billing',
			animated: summary.netInvoiceCount > 0,
			label: lbl(lang, 'Sales', 'விற்பனை')
		},
		{
			id: 'e-inv-reorder',
			source: 'inventory',
			target: 'reorder',
			animated: summary.lowCount + summary.outCount > 0,
			label: lbl(lang, 'Threshold', 'எல்லை')
		},
		{
			id: 'e-bill-taxable',
			source: 'billing',
			target: 'taxable',
			label: lbl(lang, 'Subtotal', 'கூட்டுத்தொகை')
		},
		{
			id: 'e-bill-gst',
			source: 'billing',
			target: 'gst',
			label: 'GST'
		},
		{
			id: 'e-bill-customer',
			source: 'billing',
			target: 'customer',
			label: lbl(lang, 'Billed to', 'வாடிக்கையாளர்')
		}
	];

	return { nodes, edges, summary };
}
