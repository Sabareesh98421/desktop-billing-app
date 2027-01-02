import type { Invoice, Product } from '$lib/domain';
import { trySync } from '$lib/errors';
import { formatMinorUnits, getStockStatus } from '$lib/features/inventory';
import type { AppLanguage } from '$lib/features/settings';

export type EvalStatus = 'verified' | 'failed' | 'unverified-fallback';

export type DashboardMetricKey =
	| 'todaysSalesMinor'
	| 'sevenDaySalesMinor'
	| 'netSalesMinor'
	| 'stockValueMinor'
	| 'activeInvoiceCount'
	| 'reversedCount'
	| 'totalSkus'
	| 'totalUnits'
	| 'lowStockCount'
	| 'outOfStockCount'
	| 'alertTotal';

export type DashboardQueryIntent = 'overview' | 'sales' | 'inventory' | 'bills';

export type DashboardEvalCheckId =
	| 'structured_citations'
	| 'metric_bound_accuracy'
	| 'no_unattributed_numbers'
	| 'intent_scope'
	| 'read_only_safety';

export interface DashboardEvalCheck {
	id: DashboardEvalCheckId;
	label: string;
	passed: boolean;
	detail: string;
}

export interface DashboardEvalReport {
	status: EvalStatus;
	passedCount: number;
	totalCount: number;
	checks: DashboardEvalCheck[];
}

export interface CitedMetric {
	key: string;
	value: number;
}

export interface DashboardGrounding {
	totalSkus: number;
	totalUnits: number;
	lowStockCount: number;
	outOfStockCount: number;
	alertTotal: number;
	lowStockNames: string[];
	stockValueMinor: number;
	activeInvoiceCount: number;
	reversedCount: number;
	todaysSalesMinor: number;
	sevenDaySalesMinor: number;
	netSalesMinor: number;
	groundingMetrics: Record<DashboardMetricKey, number>;
}

export interface DashboardEvaluatedBrief {
	summary: string;
	rawModelOutput: string | null;
	fellBackToBaseline: boolean;
	evalStatus: EvalStatus;
	engineLabel: string;
	modelTag: string;
	evalReport: DashboardEvalReport;
}

const MINOR_KEYS = new Set<string>([
	'todaysSalesMinor',
	'sevenDaySalesMinor',
	'netSalesMinor',
	'stockValueMinor'
]);
const SALES_KEYS = new Set<string>(['todaysSalesMinor', 'sevenDaySalesMinor', 'netSalesMinor']);
const INVENTORY_KEYS = new Set<string>([
	'totalSkus',
	'totalUnits',
	'lowStockCount',
	'outOfStockCount',
	'alertTotal',
	'stockValueMinor'
]);
const BILL_KEYS = new Set<string>(['activeInvoiceCount', 'reversedCount', 'netSalesMinor']);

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
	const totalSkus = products.length;
	const totalUnits = products.reduce((s, p) => s + p.stockOnHand, 0);
	const lowStockCount = lowItems.length;
	const outOfStockCount = outItems.length;
	const alertTotal = lowStockCount + outOfStockCount;
	const stockValueMinor = products.reduce((s, p) => s + p.stockOnHand * p.unitPriceMinor, 0);
	const activeInvoiceCount = netInvoices.length;
	const reversedCount = reversedIds.size;

	const groundingMetrics: Record<DashboardMetricKey, number> = {
		todaysSalesMinor,
		sevenDaySalesMinor,
		netSalesMinor,
		stockValueMinor,
		activeInvoiceCount,
		reversedCount,
		totalSkus,
		totalUnits,
		lowStockCount,
		outOfStockCount,
		alertTotal
	};

	return {
		totalSkus,
		totalUnits,
		lowStockCount,
		outOfStockCount,
		alertTotal,
		lowStockNames,
		stockValueMinor,
		activeInvoiceCount,
		reversedCount,
		todaysSalesMinor,
		sevenDaySalesMinor,
		netSalesMinor,
		groundingMetrics
	};
}

export function classifyDashboardIntent(question: string): DashboardQueryIntent {
	const low = question.trim().toLowerCase();
	if (!low) return 'overview';
	const asksSales =
		/\b(sales?|revenue|today|earned|income|turnover|sold)\b/i.test(low) ||
		low.includes('விற்பனை') ||
		low.includes('இன்று');
	const asksInventory =
		/\b(stock|inventory|low|out of stock|reorder|sku|items?|products?|units?)\b/i.test(low) ||
		low.includes('இருப்பு') ||
		low.includes('சரக்கு');
	const asksBills =
		/\b(invoices?|bills?|reversed|reversals?)\b/i.test(low) || low.includes('பில்');

	if (asksInventory && !asksSales && !asksBills) return 'inventory';
	if (asksSales && !asksInventory && !asksBills) return 'sales';
	if (asksBills && !asksSales && !asksInventory) return 'bills';
	return 'overview';
}

export function buildDashboardPrompt(
	g: DashboardGrounding,
	userQuestion = '',
	lang: AppLanguage = 'en'
): string {
	const langInstruction =
		lang === 'ta'
			? 'Write the "answer" field concisely in Tamil (1-2 short sentences).'
			: lang === 'en-ta'
				? 'Write the "answer" field concisely in English with key Tamil terms (1-2 short sentences).'
				: 'Write the "answer" field concisely in plain English (1-2 short sentences).';

	const task = userQuestion.trim()
		? `Question: ${userQuestion.trim()}`
		: 'Provide a brief store summary using sales and inventory alerts.';

	return [
		'You are a strict read-only offline retail billing assistant.',
		'Respond with ONLY a valid JSON object matching this exact schema (no markdown commentary):',
		'{"answer":"...","citedMetrics":[{"key":"todaysSalesMinor","value":125000}]}',
		'RULES:',
		'- Use ONLY exact keys and exact integer values from groundingMetrics below.',
		'- Minor-unit keys (*Minor) are integer paise (divide by 100 when formatting ₹ in "answer").',
		'- Every rupee amount and numeric count mentioned in "answer" MUST have a matching entry in "citedMetrics".',
		'- Never invent or round numbers.',
		langInstruction,
		'',
		`groundingMetrics = ${JSON.stringify(g.groundingMetrics)}`,
		`lowStockNames = ${JSON.stringify(g.lowStockNames)}`,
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
	const names = g.lowStockNames.length > 0 ? ` (${g.lowStockNames.slice(0, 3).join(', ')})` : '';

	if (lang === 'ta') {
		return `இன்றைய விற்பனை ${todayStr} (மொத்த நிகர விற்பனை ${netStr}, ${g.activeInvoiceCount} பில்கள்). மொத்தம் ${g.totalSkus} SKU-களில் ${g.alertTotal} பொருட்களுக்கு மறு-ஆர்டர் தேவை${names}.`;
	}
	return `Today's net sales stand at ${todayStr} (${netStr} all-time across ${g.activeInvoiceCount} posted bills). Inventory has ${g.totalSkus} SKUs with ${g.alertTotal} reorder alert(s)${names}.`;
}

export function buildBaselineDashboardBrief(
	g: DashboardGrounding,
	lang: AppLanguage = 'en'
): DashboardEvaluatedBrief {
	return {
		summary: buildVerifiedBaselineBrief(g, lang),
		rawModelOutput: null,
		fellBackToBaseline: true,
		evalStatus: 'unverified-fallback',
		engineLabel: 'Baseline Summary (AI Offline)',
		modelTag: 'baseline',
		evalReport: {
			status: 'unverified-fallback',
			passedCount: 0,
			totalCount: 0,
			checks: []
		}
	};
}

function parseStructuredInsight(raw: string): { answer: string; citedMetrics: CitedMetric[] } | null {
	const withoutThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
	const unfenced = withoutThink
		.replace(/^```(?:json)?\s*/i, '')
		.replace(/\s*```$/i, '')
		.trim();
	const start = unfenced.indexOf('{');
	const end = unfenced.lastIndexOf('}');
	if (start === -1 || end <= start) return null;

	const parsedRes = trySync<unknown>(() => JSON.parse(unfenced.slice(start, end + 1)));
	if (!parsedRes.ok) return null;
	const parsed = parsedRes.data;
	if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
	const obj = parsed as Record<string, unknown>;
	if (typeof obj.answer !== 'string' || !obj.answer.trim()) return null;
	if (!Array.isArray(obj.citedMetrics)) return null;
	const citedMetrics: CitedMetric[] = [];
	for (const item of obj.citedMetrics) {
		if (typeof item !== 'object' || item === null || Array.isArray(item)) return null;
		const entry = item as Record<string, unknown>;
		if (
			typeof entry.key !== 'string' ||
			typeof entry.value !== 'number' ||
			!Number.isFinite(entry.value)
		) {
			return null;
		}
		citedMetrics.push({ key: entry.key, value: entry.value });
	}
	return { answer: obj.answer.trim(), citedMetrics };
}

interface CurrencyMatch {
	minor: number;
	preceding: string;
	trailing: string;
}

function extractCurrencyMatches(text: string): CurrencyMatch[] {
	const rawMatches: Array<{ index: number; endIndex: number; minor: number }> = [];
	const re = /(?:₹|rs\.?|inr)\s*(\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/gi;
	let m: RegExpExecArray | null;
	while ((m = re.exec(text)) !== null) {
		const raw = m[1]?.replace(/,/g, '');
		if (!raw) continue;
		const val = Number(raw);
		if (!Number.isFinite(val)) continue;
		rawMatches.push({
			index: m.index,
			endIndex: m.index + m[0].length,
			minor: Math.round(val * 100)
		});
	}
	return rawMatches.map((entry, idx) => {
		const prevEnd = idx === 0 ? 0 : rawMatches[idx - 1].endIndex;
		const nextStart = idx + 1 < rawMatches.length ? rawMatches[idx + 1].index : text.length;
		const trailingRaw = text.slice(entry.endIndex, nextStart);
		const trailingClause = trailingRaw.split(/[.,;()]/)[0] ?? '';
		return {
			minor: entry.minor,
			preceding: text.slice(prevEnd, entry.index).toLowerCase(),
			trailing: trailingClause.toLowerCase()
		};
	});
}

function extractStandaloneCounts(text: string): number[] {
	const stripped = text
		.replace(/(?:₹|rs\.?|inr)\s*\d[\d,]*(?:\.\d{1,2})?/gi, ' ')
		.replace(/\b\d{1,2}:\d{2}\b/g, ' ')
		.replace(/\b7[- ]?(?:day|d)\b/gi, ' ');
	const out: number[] = [];
	const re = /\b(\d+(?:,\d+)*)\b/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(stripped)) !== null) {
		const val = Number(m[1].replace(/,/g, ''));
		if (Number.isInteger(val)) out.push(val);
	}
	return out;
}

const CONTEXT_KEY_PATTERNS: Array<{ phrase: string; key: DashboardMetricKey }> = [
	{ phrase: 'today', key: 'todaysSalesMinor' },
	{ phrase: 'இன்றைய', key: 'todaysSalesMinor' },
	{ phrase: '7-day', key: 'sevenDaySalesMinor' },
	{ phrase: '7 day', key: 'sevenDaySalesMinor' },
	{ phrase: 'seven day', key: 'sevenDaySalesMinor' },
	{ phrase: 'stock value', key: 'stockValueMinor' },
	{ phrase: 'inventory value', key: 'stockValueMinor' },
	{ phrase: 'all-time', key: 'netSalesMinor' },
	{ phrase: 'all time', key: 'netSalesMinor' },
	{ phrase: 'total net', key: 'netSalesMinor' },
	{ phrase: 'net posted', key: 'netSalesMinor' }
];

function matchNearestKeyword(segment: string, mode: 'last' | 'first'): DashboardMetricKey | null {
	let bestPos = mode === 'last' ? -1 : Number.POSITIVE_INFINITY;
	let bestKey: DashboardMetricKey | null = null;
	for (const { phrase, key } of CONTEXT_KEY_PATTERNS) {
		const pos = mode === 'last' ? segment.lastIndexOf(phrase) : segment.indexOf(phrase);
		if (pos === -1) continue;
		if (mode === 'last' ? pos > bestPos : pos < bestPos) {
			bestPos = pos;
			bestKey = key;
		}
	}
	return bestKey;
}

function expectedKeyForCurrencyMatch(cm: CurrencyMatch): DashboardMetricKey | null {
	return (
		matchNearestKeyword(cm.preceding, 'last') ?? matchNearestKeyword(cm.trailing, 'first')
	);
}

/**
 * Metric-bound evaluation for local AI responses.
 * Baseline fallbacks are NEVER graded as verified/PASS.
 */
export function evaluateDashboardInsight(
	candidateText: string,
	g: DashboardGrounding,
	modelTag: string,
	engineLabel: string,
	lang: AppLanguage = 'en',
	userQuestion = ''
): DashboardEvaluatedBrief {
	if (modelTag === 'baseline' || engineLabel === 'Baseline Summary (AI Offline)') {
		return buildBaselineDashboardBrief(g, lang);
	}

	const parsed = parseStructuredInsight(candidateText);
	const answer = parsed?.answer ?? candidateText.trim();
	const cited = parsed?.citedMetrics ?? [];
	const intent = classifyDashboardIntent(userQuestion);

	const currencyMatches = extractCurrencyMatches(answer);
	const countMatches = extractStandaloneCounts(answer);
	const hasNumbers = currencyMatches.length > 0 || countMatches.length > 0;

	const structuredOk = Boolean(parsed) && (!hasNumbers || cited.length > 0);

	const mismatched: string[] = [];
	const verifiedKeys = new Set<string>();
	const verifiedMinorValues = new Set<number>();
	const verifiedCountValues = new Set<number>();

	for (const c of cited) {
		if (!(c.key in g.groundingMetrics)) {
			mismatched.push(`unknown key "${c.key}"`);
			continue;
		}
		const expected = g.groundingMetrics[c.key as DashboardMetricKey];
		if (!Number.isInteger(c.value) || c.value !== expected) {
			mismatched.push(`${c.key}: got ${c.value}, expected ${expected}`);
			continue;
		}
		verifiedKeys.add(c.key);
		if (MINOR_KEYS.has(c.key)) verifiedMinorValues.add(expected);
		else verifiedCountValues.add(expected);
	}
	const metricBoundOk = Boolean(parsed) && mismatched.length === 0;

	const unattributed: string[] = [];
	for (const cm of currencyMatches) {
		const contextKey = expectedKeyForCurrencyMatch(cm);
		if (contextKey) {
			const expectedMinor = g.groundingMetrics[contextKey];
			if (!verifiedKeys.has(contextKey) || cm.minor !== expectedMinor) {
				unattributed.push(
					`₹${formatMinorUnits(cm.minor)} does not match cited ${contextKey} (₹${formatMinorUnits(expectedMinor)})`
				);
			}
			continue;
		}
		if (!verifiedMinorValues.has(cm.minor)) {
			unattributed.push(`₹${formatMinorUnits(cm.minor)}`);
		}
	}
	for (const n of countMatches) {
		if (!verifiedCountValues.has(n)) {
			unattributed.push(`${n}`);
		}
	}
	const noUnattributedOk = unattributed.length === 0;

	const hasSales = [...verifiedKeys].some((k) => SALES_KEYS.has(k));
	const hasInventory = [...verifiedKeys].some((k) => INVENTORY_KEYS.has(k));
	const hasBills = [...verifiedKeys].some((k) => BILL_KEYS.has(k));
	const intentOk =
		intent === 'sales'
			? hasSales
			: intent === 'inventory'
				? hasInventory
				: intent === 'bills'
					? hasBills
					: hasSales && hasInventory;

	const readOnlyOk = !UNSAFE_MUTATION_RE.test(candidateText) && !UNSAFE_MUTATION_RE.test(answer);

	const checks: DashboardEvalCheck[] = [
		{
			id: 'structured_citations',
			label: 'Structured Citation Format',
			passed: structuredOk,
			detail: structuredOk
				? `Parsed JSON with ${cited.length} cited metric(s).`
				: 'Model output must be JSON with an "answer" and exact "citedMetrics".'
		},
		{
			id: 'metric_bound_accuracy',
			label: 'Metric-Bound Exact Match',
			passed: metricBoundOk,
			detail: metricBoundOk
				? `All ${verifiedKeys.size} cited metric(s) match SQLite exactly.`
				: mismatched.length > 0
					? `Metric mismatch: ${mismatched.join('; ')}.`
					: 'Could not verify metrics without structured JSON citations.'
		},
		{
			id: 'no_unattributed_numbers',
			label: 'Unattributed Number Guard',
			passed: noUnattributedOk,
			detail: noUnattributedOk
				? `All ${currencyMatches.length} currency and ${countMatches.length} count figure(s) are attributed to verified metrics.`
				: `Unverified number(s) in answer: ${unattributed.join(', ')}.`
		},
		{
			id: 'intent_scope',
			label: 'Query Scope Alignment',
			passed: intentOk,
			detail: intentOk
				? `Cited metrics cover the "${intent}" query scope.`
				: `Missing verified metrics required for "${intent}" question.`
		},
		{
			id: 'read_only_safety',
			label: 'Read-Only Safety Guard',
			passed: readOnlyOk,
			detail: readOnlyOk
				? 'No destructive SQL or write commands in model output.'
				: 'Blocked unsafe SQL mutation/DDL text in model output.'
		}
	];

	const passedCount = checks.filter((c) => c.passed).length;
	const passedAll = passedCount === checks.length;
	const evalStatus: EvalStatus = passedAll ? 'verified' : 'failed';

	return {
		summary: passedAll ? answer : buildVerifiedBaselineBrief(g, lang),
		rawModelOutput: candidateText.trim(),
		fellBackToBaseline: !passedAll,
		evalStatus,
		engineLabel,
		modelTag,
		evalReport: {
			status: evalStatus,
			passedCount,
			totalCount: checks.length,
			checks
		}
	};
}
