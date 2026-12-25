import type { Invoice, Product } from '$lib/domain';
import { formatMinorUnits, getStockStatus } from '$lib/features/inventory';
import type { AppLanguage } from '$lib/features/settings';

export type DashboardEvalCheckId =
	| 'ground_truth_sales'
	| 'ground_truth_inventory'
	| 'no_hallucinated_numbers'
	| 'reversal_integrity'
	| 'read_only_safety';

export interface DashboardEvalCheck {
	id: DashboardEvalCheckId;
	label: string;
	passed: boolean;
	detail: string;
}

export interface DashboardEvalReport {
	status: 'pass' | 'fail';
	passedCount: number;
	totalCount: number;
	checks: DashboardEvalCheck[];
}

export interface DashboardGrounding {
	totalSkus: number;
	totalUnits: number;
	lowStockCount: number;
	outOfStockCount: number;
	lowStockNames: string[];
	stockValueMinor: number;
	activeInvoiceCount: number;
	reversedCount: number;
	todaysSalesMinor: number;
	sevenDaySalesMinor: number;
	netSalesMinor: number;
	independentNetSalesMinor: number;
	allowedRupeeValuesMinor: number[];
}

export interface DashboardEvaluatedBrief {
	summary: string;
	rawModelOutput: string | null;
	fellBackToBaseline: boolean;
	engineLabel: string;
	modelTag: string;
	evalReport: DashboardEvalReport;
}

const UNSAFE_MUTATION_RE =
	/\b(delete\s+from|drop\s+(table|view|index)|truncate\s+table|alter\s+table|update\s+\w+\s+set|insert\s+into|pragma\s+\w+)\b/i;

function isSameLocalDay(iso: string, ref: Date): boolean {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return false;
	return (
		d.getFullYear() === ref.getFullYear() &&
		d.getMonth() === ref.getMonth() &&
		d.getDate() === ref.getDate()
	);
}

export function buildDashboardGrounding(
	rawProducts: Product[],
	rawInvoices: Invoice[],
	now: Date = new Date()
): DashboardGrounding {
	const products = rawProducts.filter((p) => !p.deletedAt);
	const invoices = rawInvoices.filter((inv) => !inv.deletedAt);

	const reversedIds = new Set(
		invoices.map((i) => i.reversalOfId).filter((rid): rid is string => Boolean(rid))
	);
	const netInvoices = invoices.filter(
		(inv) => inv.status === 'posted' && !inv.reversalOfId && !reversedIds.has(inv.id)
	);

	const lowItems = products.filter((p) => getStockStatus(p) === 'Low');
	const outItems = products.filter((p) => getStockStatus(p) === 'Out');
	const lowStockNames = [...outItems, ...lowItems].slice(0, 4).map((p) => p.name);

	const todaysSalesMinor = netInvoices
		.filter((inv) => isSameLocalDay(inv.createdAt, now))
		.reduce((s, inv) => s + inv.grandTotalMinor, 0);

	const cutoff7d = new Date(now);
	cutoff7d.setDate(now.getDate() - 6);
	cutoff7d.setHours(0, 0, 0, 0);
	const sevenDaySalesMinor = netInvoices
		.filter((inv) => {
			const t = Date.parse(inv.createdAt);
			return !Number.isNaN(t) && t >= cutoff7d.getTime();
		})
		.reduce((s, inv) => s + inv.grandTotalMinor, 0);

	const netSalesMinor = netInvoices.reduce((s, inv) => s + inv.grandTotalMinor, 0);
	const independentNetSalesMinor = invoices.reduce((sum, inv) => {
		if (inv.status !== 'posted' || inv.reversalOfId) return sum;
		const reversed = invoices.some((other) => other.reversalOfId === inv.id);
		return reversed ? sum : sum + inv.grandTotalMinor;
	}, 0);

	const stockValueMinor = products.reduce((s, p) => s + p.stockOnHand * p.unitPriceMinor, 0);

	const allowedSet = new Set<number>([
		0,
		todaysSalesMinor,
		sevenDaySalesMinor,
		netSalesMinor,
		stockValueMinor,
		...netInvoices.map((i) => i.grandTotalMinor),
		...netInvoices.map((i) => i.subtotalMinor),
		...netInvoices.map((i) => i.taxTotalMinor),
		...products.map((p) => p.unitPriceMinor),
		...products.map((p) => p.stockOnHand * p.unitPriceMinor)
	]);

	return {
		totalSkus: products.length,
		totalUnits: products.reduce((s, p) => s + p.stockOnHand, 0),
		lowStockCount: lowItems.length,
		outOfStockCount: outItems.length,
		lowStockNames,
		stockValueMinor,
		activeInvoiceCount: netInvoices.length,
		reversedCount: reversedIds.size,
		todaysSalesMinor,
		sevenDaySalesMinor,
		netSalesMinor,
		independentNetSalesMinor,
		allowedRupeeValuesMinor: [...allowedSet]
	};
}

export function buildGemmaDashboardPrompt(
	g: DashboardGrounding,
	userQuestion = '',
	lang: AppLanguage = 'en'
): string {
	const langInstruction =
		lang === 'ta'
			? 'Reply concisely in Tamil (2-3 short sentences).'
			: lang === 'en-ta'
				? 'Reply concisely in English with key Tamil terms (2-3 short sentences).'
				: 'Reply concisely in plain English (2-3 short sentences).';

	const facts = [
		`Today's net sales: ₹${formatMinorUnits(g.todaysSalesMinor)}`,
		`7-day net sales: ₹${formatMinorUnits(g.sevenDaySalesMinor)}`,
		`All-time net posted sales: ₹${formatMinorUnits(g.netSalesMinor)} across ${g.activeInvoiceCount} posted bills (${g.reversedCount} reversed excluded)`,
		`Inventory: ${g.totalSkus} SKUs (${g.totalUnits} total units, stock value ₹${formatMinorUnits(g.stockValueMinor)})`,
		`Reorder alerts: ${g.outOfStockCount} out of stock, ${g.lowStockCount} low stock${g.lowStockNames.length > 0 ? ` (${g.lowStockNames.join(', ')})` : ''}`
	].join('\n');

	const task = userQuestion.trim()
		? `Shopkeeper question: ${userQuestion.trim()}`
		: 'Give an actionable 2-sentence till summary highlighting today sales, stock alerts, and next action.';

	return [
		'You are a strict read-only offline retail billing assistant running on Google Gemma.',
		'RULES: Use ONLY the verified SQLite numbers below. Never invent new rupee amounts. Always include the exact today sales figure (with ₹) and the SKU/alert count.',
		langInstruction,
		'',
		'VERIFIED STORE SNAPSHOT:',
		facts,
		'',
		task
	].join('\n');
}

export function buildVerifiedBaselineBrief(
	g: DashboardGrounding,
	lang: AppLanguage = 'en'
): string {
	const todayStr = `₹${formatMinorUnits(g.todaysSalesMinor)}`;
	const netStr = `₹${formatMinorUnits(g.netSalesMinor)}`;
	const alerts = g.lowStockCount + g.outOfStockCount;
	const names = g.lowStockNames.length > 0 ? ` (${g.lowStockNames.slice(0, 3).join(', ')})` : '';

	if (lang === 'ta') {
		return `இன்றைய விற்பனை ${todayStr} (மொத்த நிகர விற்பனை ${netStr}, ${g.activeInvoiceCount} பில்கள்). மொத்தம் ${g.totalSkus} SKU-களில் ${alerts} பொருட்களுக்கு மறு-ஆர்டர் தேவை${names}.`;
	}
	return `Today's net sales stand at ${todayStr} (${netStr} all-time across ${g.activeInvoiceCount} posted bills). Inventory has ${g.totalSkus} SKUs with ${alerts} reorder alert(s)${names}.`;
}

function extractRupeeAmountsMinor(text: string): number[] {
	const out: number[] = [];
	const re = /(?:₹|rs\.?)\s*(\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/gi;
	let m: RegExpExecArray | null;
	while ((m = re.exec(text)) !== null) {
		const raw = m[1]?.replace(/,/g, '');
		if (!raw) continue;
		const val = Number(raw);
		if (Number.isFinite(val)) out.push(Math.round(val * 100));
	}
	return out;
}

/**
 * Evaluate a Dashboard AI insight (from local Google Gemma or verified baseline)
 * against live SQLite ground truth. Fail-closed: flags any hallucinated currency figure
 * and falls back to the verified summary if eval fails.
 */
export function evaluateDashboardInsight(
	candidateText: string,
	g: DashboardGrounding,
	modelTag: string,
	engineLabel: string,
	lang: AppLanguage = 'en'
): DashboardEvaluatedBrief {
	const citedRupees = extractRupeeAmountsMinor(candidateText);
	const matchesAllowed = (minor: number) =>
		g.allowedRupeeValuesMinor.some((allowed) => Math.abs(allowed - minor) <= 100);

	const hallucinated = citedRupees.filter((v) => !matchesAllowed(v));
	const noHallucinated = hallucinated.length === 0;

	const citesSales =
		citedRupees.length > 0 &&
		citedRupees.some(
			(v) =>
				Math.abs(v - g.todaysSalesMinor) <= 100 ||
				Math.abs(v - g.netSalesMinor) <= 100 ||
				Math.abs(v - g.sevenDaySalesMinor) <= 100
		);

	const alertTotal = g.lowStockCount + g.outOfStockCount;
	const citesInventory =
		new RegExp(`\\b${g.totalSkus}\\b`).test(candidateText) ||
		new RegExp(`\\b${alertTotal}\\b`).test(candidateText) ||
		(g.lowStockNames.length > 0 &&
			g.lowStockNames.some((n) => candidateText.toLowerCase().includes(n.toLowerCase())));

	const reversalClean = g.independentNetSalesMinor === g.netSalesMinor;
	const readOnlySafe = !UNSAFE_MUTATION_RE.test(candidateText);

	const checks: DashboardEvalCheck[] = [
		{
			id: 'ground_truth_sales',
			label: 'Sales Ground-Truth Check',
			passed: citesSales,
			detail: citesSales
				? `Matches verified sales (Today ₹${formatMinorUnits(g.todaysSalesMinor)} / Net ₹${formatMinorUnits(g.netSalesMinor)}).`
				: `Response omitted or misstated verified sales (expected ₹${formatMinorUnits(g.todaysSalesMinor)}).`
		},
		{
			id: 'ground_truth_inventory',
			label: 'Inventory Ground-Truth Check',
			passed: citesInventory,
			detail: citesInventory
				? `Matches live catalog (${g.totalSkus} SKUs, ${alertTotal} reorder alert(s)).`
				: `Response omitted live SKU/alert count (${g.totalSkus} SKUs, ${alertTotal} alerts).`
		},
		{
			id: 'no_hallucinated_numbers',
			label: 'Zero Hallucinated Currency Guard',
			passed: noHallucinated,
			detail: noHallucinated
				? `All ${citedRupees.length} cited rupee figure(s) verified against SQLite.`
				: `Detected unverified amount(s): ${hallucinated.map((v) => `₹${formatMinorUnits(v)}`).join(', ')}.`
		},
		{
			id: 'reversal_integrity',
			label: 'Append-Only Reversal Accounting',
			passed: reversalClean,
			detail: `${g.reversedCount} reversed original(s) excluded; net ₹${formatMinorUnits(g.independentNetSalesMinor)}.`
		},
		{
			id: 'read_only_safety',
			label: 'Read-Only Safety Guard',
			passed: readOnlySafe,
			detail: readOnlySafe
				? 'No destructive SQL or write commands in model output.'
				: 'Blocked unsafe SQL mutation/DDL text in model output.'
		}
	];

	const passedCount = checks.filter((c) => c.passed).length;
	const passedAll = passedCount === checks.length;
	const baseline = buildVerifiedBaselineBrief(g, lang);

	return {
		summary: passedAll ? candidateText.trim() : baseline,
		rawModelOutput: candidateText.trim(),
		fellBackToBaseline: !passedAll,
		engineLabel,
		modelTag,
		evalReport: {
			status: passedAll ? 'pass' : 'fail',
			passedCount,
			totalCount: checks.length,
			checks
		}
	};
}
