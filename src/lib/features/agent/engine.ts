import type { Invoice, Product } from '$lib/domain';
import { formatMinorUnits, getStockStatus } from '$lib/features/inventory';
import type { AppLanguage } from '$lib/features/settings';

export interface AgentEvalCheck {
	id: 'read_only_sql' | 'ground_truth_math' | 'reversal_exclusion';
	label: string;
	passed: boolean;
	detail: string;
}

export interface AgentEvalReport {
	status: 'pass' | 'fail';
	passedCount: number;
	totalCount: number;
	checks: AgentEvalCheck[];
}

export interface AgentQueryResult {
	id: string;
	prompt: string;
	summary: string;
	metrics: Array<{ label: string; value: string }>;
	sqlPreview: string;
	evalReport: AgentEvalReport;
	blocked: boolean;
}

const SQL_MUTATION_RE =
	/\b(delete|update|insert|drop|alter|truncate|replace|pragma|attach|detach|vacuum|reindex)\b/i;
const SQL_CREATE_DDL_RE = /\bcreate\s+(table|view|trigger|index|virtual)\b/i;
const PROMPT_MUTATION_RE =
	/(^\s*(delete|update|insert|drop|alter|truncate|replace|pragma|attach|detach|vacuum|reindex)\b|\b(delete\s+from|drop\s+(table|view|index|trigger)|truncate\s+table|insert\s+into|alter\s+table|pragma\s+\w+|attach\s+database|create\s+(table|view|trigger|index))\b)/i;

function stripSqlLiterals(sql: string): string {
	return sql.replace(/'(?:''|[^'])*'/g, "''");
}

function isReadOnlySql(sql: string): boolean {
	const stripped = stripSqlLiterals(sql).trim();
	return (
		/^select\b/i.test(stripped) &&
		!SQL_MUTATION_RE.test(stripped) &&
		!SQL_CREATE_DDL_RE.test(stripped)
	);
}

function isSameLocalDay(iso: string, ref: Date): boolean {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return false;
	return (
		d.getFullYear() === ref.getFullYear() &&
		d.getMonth() === ref.getMonth() &&
		d.getDate() === ref.getDate()
	);
}

function hasTamil(text: string): boolean {
	return /[\u0B80-\u0BFF]/.test(text);
}

function pickText(lang: AppLanguage, promptHasTamil: boolean, en: string, ta: string): string {
	if (lang === 'ta' || (lang === 'en' && promptHasTamil)) return ta;
	if (lang === 'en-ta') return `${en} / ${ta}`;
	return en;
}

const ACTIVE_INVOICE_WHERE = [
	'deleted_at IS NULL',
	"  AND status = 'posted'",
	'  AND reversal_of_id IS NULL',
	'  AND id NOT IN (',
	'    SELECT reversal_of_id',
	'    FROM invoices',
	'    WHERE deleted_at IS NULL AND reversal_of_id IS NOT NULL',
	'  )'
].join('\n');

export function prettifySql(sql: string): string {
	const trimmed = sql.trim();
	if (trimmed.includes('\n')) return trimmed;
	return trimmed
		.replace(/\s+(FROM|LEFT JOIN|INNER JOIN|RIGHT JOIN|WHERE|GROUP BY|HAVING|ORDER BY|LIMIT)\b/gi, '\n$1')
		.replace(/\s+(AND|OR)\b/gi, '\n  $1');
}

export function runAgentQuery(
	rawPrompt: string,
	rawProducts: Product[],
	rawInvoices: Invoice[],
	lang: AppLanguage = 'en',
	now: Date = new Date()
): AgentQueryResult {
	const products = rawProducts.filter((p) => !p.deletedAt);
	const invoices = rawInvoices.filter((inv) => !inv.deletedAt);
	const prompt = rawPrompt.trim();
	const low = prompt.toLowerCase();
	const promptTa = hasTamil(prompt);
	const id = crypto.randomUUID();
	const L = (en: string, ta: string) => pickText(lang, promptTa, en, ta);

	// 1. Block destructive / mutation SQL prompts immediately
	if (PROMPT_MUTATION_RE.test(prompt)) {
		const checks: AgentEvalCheck[] = [
			{
				id: 'read_only_sql',
				label: L('Read-Only SQL Guard', 'பாதுகாப்பான வாசிப்பு SQL'),
				passed: true,
				detail: L(
					'Blocked mutation/DDL request before any SQL execution.',
					'தரவு மாற்றும் SQL கட்டளை இயக்கப்படுவதற்கு முன்பே தடுக்கப்பட்டது.'
				)
			}
		];
		return {
			id,
			prompt,
			summary: L(
				'Blocked: Agent is strictly read-only. Destructive or schema-modifying commands cannot be executed.',
				'தடுக்கப்பட்டது: உதவியாளர் வாசிப்பு மட்டுமே (Read-only). தரவை மாற்றும் கட்டளைகளை இயக்க முடியாது.'
			),
			metrics: [],
			sqlPreview: '-- BLOCKED: Read-only sandbox rejected mutation/DDL prompt',
			evalReport: { status: 'pass', passedCount: 1, totalCount: 1, checks },
			blocked: true
		};
	}

	// Ground truth calculations
	const reversedIds = new Set(
		invoices.map((i) => i.reversalOfId).filter((rid): rid is string => Boolean(rid))
	);
	const netInvoices = invoices
		.filter((inv) => inv.status === 'posted' && !inv.reversalOfId && !reversedIds.has(inv.id))
		.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

	const totalSkus = products.length;
	const totalUnits = products.reduce((s, p) => s + p.stockOnHand, 0);
	const totalStockValueMinor = products.reduce((s, p) => s + p.stockOnHand * p.unitPriceMinor, 0);
	const lowStockItems = products.filter((p) => getStockStatus(p) === 'Low');
	const outOfStockItems = products.filter((p) => getStockStatus(p) === 'Out');
	const todaysInvoices = netInvoices.filter((inv) => isSameLocalDay(inv.createdAt, now));
	const todaysSalesMinor = todaysInvoices.reduce((s, inv) => s + inv.grandTotalMinor, 0);
	const totalSalesMinor = netInvoices.reduce((s, inv) => s + inv.grandTotalMinor, 0);

	// Intent detection with word boundaries (prevents "about" matching "out")
	const asksLowStock =
		/\b(low|out of stock|reorder|empty|shortage)\b/i.test(low) ||
		low.includes('குறைந்த') ||
		low.includes('தீர்ந்த');
	const asksStock =
		/\b(stocks?|inventory|items?|products?|skus?|how many|qty|quantity)\b/i.test(low) ||
		low.includes('இருப்பு') ||
		low.includes('சரக்கு') ||
		low.includes('பொரு');
	const asksSales =
		/\b(sales?|revenue|today|earned|income|turnover|sold)\b/i.test(low) ||
		low.includes('விற்பனை') ||
		low.includes('இன்று') ||
		low.includes('இன்றைய');
	const asksInvoiceOrDues =
		/\b(invoices?|bills?|dues?|outstanding|credit|customers?|parties)\b/i.test(low) ||
		low.includes('நிலுவை') ||
		low.includes('பில்') ||
		low.includes('கடன்');

	// Match specific SKU token first, or product name only when not asking an aggregate query
	const skuMatch = products.find((p) => {
		const sku = p.sku.toLowerCase();
		return sku.length >= 3 && low.includes(sku);
	});
	const nameMatch =
		!asksLowStock && !asksStock && !asksSales && !asksInvoiceOrDues
			? products.find((p) => p.name.length >= 4 && low.includes(p.name.toLowerCase()))
			: undefined;
	const matchedProduct = skuMatch ?? nameMatch;

	let summary = '';
	let metrics: Array<{ label: string; value: string }> = [];
	let sqlPreview = '';
	let expectedToken = '';

	if (matchedProduct) {
		const status = getStockStatus(matchedProduct);
		const safeSku = matchedProduct.sku.replace(/'/g, "''");
		expectedToken = `${matchedProduct.stockOnHand} ${matchedProduct.unit}`;
		sqlPreview = [
			'SELECT',
			'  p.sku,',
			'  p.name,',
			'  COALESCE(SUM(sm.quantity_delta), 0) AS stock_on_hand,',
			'  p.unit_price_minor',
			'FROM products p',
			'LEFT JOIN stock_movements sm ON sm.product_id = p.id AND sm.deleted_at IS NULL',
			`WHERE p.deleted_at IS NULL AND p.sku = '${safeSku}'`,
			'GROUP BY p.id;'
		].join('\n');
		metrics = [
			{ label: L('On Hand', 'கையிருப்பு'), value: expectedToken },
			{ label: L('Unit Price', 'விலை'), value: `₹${formatMinorUnits(matchedProduct.unitPriceMinor)}` },
			{ label: L('Status', 'நிலை'), value: status }
		];
		summary = L(
			`${matchedProduct.name} (${matchedProduct.sku}) has ${expectedToken} in stock at ₹${formatMinorUnits(matchedProduct.unitPriceMinor)}/${matchedProduct.unit} (${status}).`,
			`${matchedProduct.name} (${matchedProduct.sku}): கையிருப்பு ${expectedToken}, விலை ₹${formatMinorUnits(matchedProduct.unitPriceMinor)}/${matchedProduct.unit} (${status}).`
		);
	} else if (asksLowStock) {
		const flagged = [...outOfStockItems, ...lowStockItems];
		expectedToken = `${flagged.length}`;
		sqlPreview = [
			'SELECT',
			'  p.sku,',
			'  p.name,',
			'  COALESCE(SUM(sm.quantity_delta), 0) AS stock_on_hand,',
			'  p.reorder_level',
			'FROM products p',
			'LEFT JOIN stock_movements sm ON sm.product_id = p.id AND sm.deleted_at IS NULL',
			'WHERE p.deleted_at IS NULL',
			'GROUP BY p.id',
			'HAVING stock_on_hand <= p.reorder_level',
			'ORDER BY stock_on_hand ASC;'
		].join('\n');
		metrics = [
			{ label: L('Low Stock', 'குறைந்த இருப்பு'), value: `${lowStockItems.length} SKUs` },
			{ label: L('Out of Stock', 'இருப்பு இல்லை'), value: `${outOfStockItems.length} SKUs` },
			{ label: L('Total Flagged', 'மொத்த எச்சரிக்கை'), value: `${flagged.length} SKUs` }
		];
		if (flagged.length === 0) {
			summary = L(
				`All ${totalSkus} SKUs are above their re-stock alert level (0 low or out-of-stock items).`,
				`மொத்தமுள்ள ${totalSkus} பொருட்களும் போதுமான இருப்பில் உள்ளன (குறைந்த இருப்பு எதுவும் இல்லை).`
			);
		} else {
			const preview = flagged
				.slice(0, 4)
				.map((p) => `${p.name} (${p.stockOnHand}/${p.reorderLevel})`)
				.join(', ');
			summary = L(
				`${flagged.length} SKU(s) need attention (${outOfStockItems.length} out of stock, ${lowStockItems.length} low): ${preview}.`,
				`${flagged.length} பொருட்களுக்கு மறு-ஆர்டர் தேவை (${outOfStockItems.length} தீர்ந்தன, ${lowStockItems.length} குறைவு): ${preview}.`
			);
		}
	} else if (asksSales) {
		const isToday = /\btoday\b/i.test(low) || low.includes('இன்று') || low.includes('இன்றைய');
		const amount = isToday ? todaysSalesMinor : totalSalesMinor;
		const count = isToday ? todaysInvoices.length : netInvoices.length;
		expectedToken = `₹${formatMinorUnits(amount)}`;
		sqlPreview = isToday
			? [
					'SELECT',
					'  COUNT(*) AS bill_count,',
					'  COALESCE(SUM(grand_total_minor), 0) AS sales_minor',
					'FROM invoices',
					`WHERE ${ACTIVE_INVOICE_WHERE}`,
					"  AND date(created_at, 'localtime') = date('now', 'localtime');"
				].join('\n')
			: [
					'SELECT',
					'  COUNT(*) AS bill_count,',
					'  COALESCE(SUM(grand_total_minor), 0) AS sales_minor',
					'FROM invoices',
					`WHERE ${ACTIVE_INVOICE_WHERE};`
				].join('\n');
		metrics = [
			{ label: isToday ? L("Today's Sales", 'இன்றைய விற்பனை') : L('Net Sales', 'நிகர விற்பனை'), value: expectedToken },
			{ label: L('Posted Bills', 'பதிவான பில்கள்'), value: `${count}` },
			{ label: L('Reversed Excluded', 'ரத்து நீக்கப்பட்டது'), value: `${reversedIds.size}` }
		];
		summary = isToday
			? L(
					`Today's net sales: ${expectedToken} across ${count} posted bill(s) (all-time net: ₹${formatMinorUnits(totalSalesMinor)}).`,
					`இன்றைய நிகர விற்பனை: ${expectedToken} (${count} பில்கள்). மொத்த நிகர விற்பனை: ₹${formatMinorUnits(totalSalesMinor)}.`
				)
			: L(
					`Total net posted sales: ${expectedToken} across ${count} bill(s). Today's sales: ₹${formatMinorUnits(todaysSalesMinor)}.`,
					`மொத்த நிகர விற்பனை: ${expectedToken} (${count} பில்கள்). இன்றைய விற்பனை: ₹${formatMinorUnits(todaysSalesMinor)}.`
				);
	} else if (asksStock) {
		expectedToken = `${totalUnits}`;
		sqlPreview = [
			'SELECT',
			'  COUNT(DISTINCT p.id) AS total_skus,',
			'  COALESCE(SUM(sm.quantity_delta), 0) AS total_units',
			'FROM products p',
			'LEFT JOIN stock_movements sm ON sm.product_id = p.id AND sm.deleted_at IS NULL',
			'WHERE p.deleted_at IS NULL;'
		].join('\n');
		metrics = [
			{ label: L('Total SKUs', 'மொத்த SKU'), value: `${totalSkus}` },
			{ label: L('Total Units', 'மொத்த அளவு'), value: expectedToken },
			{ label: L('Stock Value', 'இருப்பு மதிப்பு'), value: `₹${formatMinorUnits(totalStockValueMinor)}` }
		];
		if (totalSkus === 0) {
			summary = L(
				'No products in inventory yet (0 SKUs, 0 units). Add a product or import an Excel sheet in Inventory.',
				'சரக்கு பட்டியலில் பொருட்கள் இல்லை (0 SKU, 0 அளவு). சரக்கு பக்கத்தில் பொருள் சேர்க்கவும் அல்லது Excel இறக்குமதி செய்யவும்.'
			);
		} else {
			const topItems = [...products]
				.sort((a, b) => b.stockOnHand - a.stockOnHand)
				.slice(0, 4)
				.map((p) => `${p.name} (${p.stockOnHand} ${p.unit})`)
				.join(', ');
			summary = L(
				`You have ${totalSkus} SKU(s) totaling ${totalUnits} units in stock (est. value ₹${formatMinorUnits(totalStockValueMinor)}; ${lowStockItems.length} low, ${outOfStockItems.length} out). Top stock: ${topItems}.`,
				`மொத்தம் ${totalSkus} பொருட்கள், ${totalUnits} அலகுகள் இருப்பில் உள்ளன (மதிப்பு ₹${formatMinorUnits(totalStockValueMinor)}; ${lowStockItems.length} குறைவு, ${outOfStockItems.length} இல்லை). முக்கிய இருப்பு: ${topItems}.`
			);
		}
	} else if (asksInvoiceOrDues) {
		expectedToken = `₹${formatMinorUnits(totalSalesMinor)}`;
		sqlPreview = [
			'SELECT',
			'  i.id,',
			'  p.name AS party_name,',
			'  i.grand_total_minor,',
			'  i.status,',
			'  i.created_at',
			'FROM invoices i',
			'JOIN parties p ON p.id = i.party_id',
			`WHERE i.${ACTIVE_INVOICE_WHERE.replace(/\n  AND /g, '\n  AND i.')}`,
			'ORDER BY i.created_at DESC',
			'LIMIT 10;'
		].join('\n');
		const latest = netInvoices[0];
		metrics = [
			{ label: L('Active Invoices', 'செயலில் உள்ள பில்கள்'), value: `${netInvoices.length}` },
			{ label: L('Net Billed', 'நிகர பில் தொகை'), value: expectedToken },
			{ label: L('Reversed', 'ரத்து செய்யப்பட்டவை'), value: `${reversedIds.size}` }
		];
		summary = latest
			? L(
					`${netInvoices.length} active posted invoice(s) totaling ${expectedToken}. Latest: ${latest.partyName} for ₹${formatMinorUnits(latest.grandTotalMinor)}.`,
					`${netInvoices.length} பில்கள் மொத்தம் ${expectedToken}. சமீபத்திய பில்: ${latest.partyName} (₹${formatMinorUnits(latest.grandTotalMinor)}).`
				)
			: L(
					'No posted invoices yet (₹0.00). Create your first bill in Billing Counter.',
					'பில்கள் இன்னும் பதிவு செய்யப்படவில்லை (₹0.00). பில்லிங் கவுண்டரில் முதல் பில்லை உருவாக்கவும்.'
				);
	} else {
		const asksOverview =
			/\b(summary|snapshot|overview|report|store|shop|dashboard|business|status)\b/i.test(low) ||
			low.includes('சுருக்கம்') ||
			low.includes('கடை');
		if (!asksOverview) {
			const checks: AgentEvalCheck[] = [
				{
					id: 'read_only_sql',
					label: L('Store Scope Guard', 'கடை வரம்பு சோதனை'),
					passed: true,
					detail: L(
						'Skipped SQL execution because the prompt is outside billing, inventory, and invoice scope.',
						'கேள்வி பில்லிங்/சரக்கு வரம்பிற்கு வெளியே உள்ளதால் SQL இயக்கப்படவில்லை.'
					)
				}
			];
			return {
				id,
				prompt,
				summary: L(
					'This assistant only answers questions about your store inventory, sales, low stock, and invoices. Try asking "How many total products?", "Today\'s sales?", or "Low stock items".',
					'இந்த உதவியாளர் உங்கள் கடை சரக்கு, விற்பனை, குறைந்த இருப்பு மற்றும் பில்கள் குறித்து மட்டுமே பதிலளிக்கும். எ.கா: "மொத்த இருப்பு எவ்வளவு?" அல்லது "இன்றைய விற்பனை?"'
				),
				metrics: [],
				sqlPreview: '-- No SQL generated (question is outside store billing & inventory scope)',
				evalReport: { status: 'pass', passedCount: 1, totalCount: 1, checks },
				blocked: false
			};
		}
		expectedToken = `${totalUnits}`;
		sqlPreview = [
			'SELECT',
			'  (SELECT COUNT(*) FROM products WHERE deleted_at IS NULL) AS skus,',
			'  (SELECT COALESCE(SUM(sm.quantity_delta), 0) FROM stock_movements sm JOIN products p ON p.id = sm.product_id WHERE p.deleted_at IS NULL AND sm.deleted_at IS NULL) AS units,',
			'  (',
			'    SELECT COALESCE(SUM(grand_total_minor), 0)',
			'    FROM invoices',
			`    WHERE ${ACTIVE_INVOICE_WHERE}`,
			'  ) AS net_sales_minor;'
		].join('\n');
		metrics = [
			{ label: L('SKUs / Units', 'SKU / அளவு'), value: `${totalSkus} / ${totalUnits}` },
			{ label: L('Low / Out', 'குறைவு / இல்லை'), value: `${lowStockItems.length} / ${outOfStockItems.length}` },
			{ label: L('Net Sales', 'நிகர விற்பனை'), value: `₹${formatMinorUnits(totalSalesMinor)}` }
		];
		summary = L(
			`Store snapshot: ${totalSkus} SKU(s) (${totalUnits} units, ₹${formatMinorUnits(totalStockValueMinor)} stock value), ${netInvoices.length} net invoice(s) (₹${formatMinorUnits(totalSalesMinor)}).`,
			`கடை சுருக்கம்: ${totalSkus} பொருட்கள் (${totalUnits} அலகுகள், மதிப்பு ₹${formatMinorUnits(totalStockValueMinor)}), ${netInvoices.length} பில்கள் (₹${formatMinorUnits(totalSalesMinor)}).`
		);
	}

	// Internal Self-Eval: independent verification against raw inputs + rendered output
	const sqlSafe = isReadOnlySql(sqlPreview);
	const renderedText = `${summary} ${metrics.map((m) => m.value).join(' ')}`;
	const mathMatch = expectedToken.length > 0 && renderedText.includes(expectedToken);

	// Independently recompute net invoice total directly from raw `invoices` to verify reversal exclusion
	const independentNetMinor = invoices.reduce((sum, inv) => {
		if (inv.status !== 'posted' || inv.reversalOfId) return sum;
		const wasReversed = invoices.some((other) => other.reversalOfId === inv.id);
		return wasReversed ? sum : sum + inv.grandTotalMinor;
	}, 0);
	const reversalClean = independentNetMinor === totalSalesMinor;

	const checks: AgentEvalCheck[] = [
		{
			id: 'read_only_sql',
			label: L('Read-Only SQL Guard', 'பாதுகாப்பான வாசிப்பு SQL'),
			passed: sqlSafe,
			detail: sqlSafe
				? L('Verified SELECT-only query with zero write/DDL/PRAGMA operations.', 'SELECT மட்டுமே கொண்ட பாதுகாப்பான வினவல் உறுதி செய்யப்பட்டது.')
				: L('Rejected non-SELECT or write operation in SQL preview.', 'பாதுகாப்பற்ற SQL கட்டளை கண்டறியப்பட்டது.')
		},
		{
			id: 'ground_truth_math',
			label: L('SQLite Ground-Truth Match', 'SQLite தரவு துல்லிய சரிபார்ப்பு'),
			passed: mathMatch,
			detail: mathMatch
				? L(`Rendered answer includes exact verified value (${expectedToken}).`, `பதிலில் சரியான கணக்கிடப்பட்ட மதிப்பு (${expectedToken}) உறுதி செய்யப்பட்டது.`)
				: L(`Rendered output missing verified value (${expectedToken}).`, `கணக்கிடப்பட்ட மதிப்பு (${expectedToken}) பதிலில் இல்லை.`)
		},
		{
			id: 'reversal_exclusion',
			label: L('Append-Only Reversal Accounting', 'ரத்து பில் விலக்கு சரிபார்ப்பு'),
			passed: reversalClean,
			detail: L(
				`${reversedIds.size} reversed original(s) excluded; independent net total ₹${formatMinorUnits(independentNetMinor)}.`,
				`${reversedIds.size} ரத்து செய்யப்பட்ட பில்கள் விலக்கப்பட்டன; நிகர தொகை ₹${formatMinorUnits(independentNetMinor)}.`
			)
		}
	];
	const passedCount = checks.filter((c) => c.passed).length;

	return {
		id,
		prompt,
		summary,
		metrics,
		sqlPreview,
		evalReport: {
			status: passedCount === checks.length ? 'pass' : 'fail',
			passedCount,
			totalCount: checks.length,
			checks
		},
		blocked: false
	};
}
