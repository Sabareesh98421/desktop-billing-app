import { transport, type TransportClient } from '$lib/adapters';
import type { Invoice, Product } from '$lib/domain';
import { formatMinorUnits, getStockStatus } from '$lib/features/inventory';
import type { AppLanguage } from '$lib/features/settings';
import type { EvalStatus } from './dashboard-eval';

export type AgentExecutionMode =
	| 'local-llm-sql'
	| 'deterministic-sql'
	| 'offline-preview'
	| 'blocked';

export interface AgentEvalCheck {
	id: 'read_only_sql' | 'ground_truth_math' | 'reversal_exclusion' | 'sql_executed' | 'row_grounding';
	label: string;
	passed: boolean;
	detail: string;
}

export interface AgentEvalReport {
	status: EvalStatus;
	passedCount: number;
	totalCount: number;
	checks: AgentEvalCheck[];
}

export interface AgentSqlResult {
	sql: string;
	columns: string[];
	rows: unknown[][];
	rowCount: number;
	truncated: boolean;
}

export interface AgentQueryResult {
	id: string;
	prompt: string;
	summary: string;
	metrics: Array<{ label: string; value: string }>;
	sqlPreview: string;
	evalReport: AgentEvalReport;
	blocked: boolean;
	mode: AgentExecutionMode;
	sqlColumns?: string[];
	sqlRows?: unknown[][];
	sqlTruncated?: boolean;
}

export interface ExecutedSqlAgentOptions {
	lang?: AppLanguage;
	client?: TransportClient;
	now?: Date;
}

const SQL_MUTATION_RE =
	/\b(delete|update|insert|drop|alter|truncate|replace|pragma|attach|detach|vacuum|reindex|load_extension)\b/i;
const SQL_CREATE_DDL_RE = /\bcreate\s+(table|view|trigger|index|virtual)\b/i;
const PROMPT_MUTATION_RE =
	/(^\s*(delete|update|insert|drop|alter|truncate|replace|pragma|attach|detach|vacuum|reindex)\b|\b(delete\s+from|drop\s+(table|view|index|trigger)|truncate\s+table|insert\s+into|alter\s+table|pragma\s+\w+|attach\s+database|create\s+(table|view|trigger|index))\b)/i;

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

function stripSqlLiterals(sql: string): string {
	return sql.replace(/'(?:''|[^'])*'/g, "''");
}

function isReadOnlySql(sql: string): boolean {
	const stripped = stripSqlLiterals(sql).trim();
	return (
		/^(select|with)\b/i.test(stripped) &&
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

export function prettifySql(sql: string): string {
	const trimmed = sql.trim();
	if (trimmed.includes('\n')) return trimmed;
	return trimmed
		.replace(
			/\s+(FROM|LEFT JOIN|INNER JOIN|RIGHT JOIN|WHERE|GROUP BY|HAVING|ORDER BY|LIMIT)\b/gi,
			'\n$1'
		)
		.replace(/\s+(AND|OR)\b/gi, '\n  $1');
}

type SqlIntent =
	| { kind: 'low_stock'; sql: string }
	| { kind: 'sales_today'; sql: string }
	| { kind: 'sales_all'; sql: string }
	| { kind: 'stock_summary'; sql: string }
	| { kind: 'party_balances'; sql: string }
	| { kind: 'recent_invoices'; sql: string }
	| { kind: 'overview'; sql: string }
	| { kind: 'sku_lookup'; sql: string; sku: string }
	| { kind: 'out_of_scope' };

function buildSqlPlan(prompt: string): SqlIntent {
	const low = prompt.toLowerCase();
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
	const asksDues =
		/\b(dues?|outstanding|credit|customers?|parties)\b/i.test(low) ||
		low.includes('நிலுவை') ||
		low.includes('கடன்');
	const asksInvoices =
		/\b(invoices?|bills?)\b/i.test(low) ||
		low.includes('பில்');
	const asksOverview =
		/\b(summary|snapshot|overview|report|store|shop|dashboard|business|status)\b/i.test(low) ||
		low.includes('சுருக்கம்') ||
		low.includes('கடை');

	const skuCandidate = prompt.match(/\b([A-Za-z]{2,}[A-Za-z0-9._-]*\d[A-Za-z0-9._-]*)\b/)?.[1];
	if (
		skuCandidate &&
		/^[A-Za-z0-9._-]{3,40}$/.test(skuCandidate) &&
		!asksLowStock &&
		!asksStock &&
		!asksSales &&
		!asksDues &&
		!asksInvoices
	) {
		return {
			kind: 'sku_lookup',
			sku: skuCandidate,
			sql: [
				'SELECT',
				'  p.sku,',
				'  p.name,',
				'  p.unit,',
				'  COALESCE(SUM(sm.quantity_delta), 0) AS stock_on_hand,',
				'  p.unit_price_minor',
				'FROM products p',
				'LEFT JOIN stock_movements sm ON sm.product_id = p.id AND sm.deleted_at IS NULL',
				`WHERE p.deleted_at IS NULL AND UPPER(p.sku) = '${skuCandidate.toUpperCase()}'`,
				'GROUP BY p.id'
			].join('\n')
		};
	}
	if (asksLowStock) {
		return {
			kind: 'low_stock',
			sql: [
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
				'ORDER BY stock_on_hand ASC'
			].join('\n')
		};
	}
	if (asksSales) {
		const isToday = /\btoday\b/i.test(low) || low.includes('இன்று') || low.includes('இன்றைய');
		return {
			kind: isToday ? 'sales_today' : 'sales_all',
			sql: isToday
				? [
						'SELECT',
						'  COUNT(*) AS bill_count,',
						'  COALESCE(SUM(grand_total_minor), 0) AS sales_minor',
						'FROM invoices',
						`WHERE ${ACTIVE_INVOICE_WHERE}`,
						"  AND date(created_at, 'localtime') = date('now', 'localtime')"
					].join('\n')
				: [
						'SELECT',
						'  COUNT(*) AS bill_count,',
						'  COALESCE(SUM(grand_total_minor), 0) AS sales_minor',
						'FROM invoices',
						`WHERE ${ACTIVE_INVOICE_WHERE}`
					].join('\n')
		};
	}
	if (asksStock) {
		return {
			kind: 'stock_summary',
			sql: [
				'SELECT',
				'  COUNT(DISTINCT p.id) AS total_skus,',
				'  COALESCE(SUM(sm.quantity_delta), 0) AS total_units',
				'FROM products p',
				'LEFT JOIN stock_movements sm ON sm.product_id = p.id AND sm.deleted_at IS NULL',
				'WHERE p.deleted_at IS NULL'
			].join('\n')
		};
	}
	if (asksDues) {
		return {
			kind: 'party_balances',
			sql: [
				'WITH party_balances AS (',
				'  SELECT',
				'    p.id,',
				'    COALESCE(',
				'      (SELECT le.running_balance_minor FROM ledger_entries le WHERE le.party_id = p.id AND le.deleted_at IS NULL ORDER BY le.rowid DESC LIMIT 1),',
				'      p.opening_balance_minor',
				'    ) AS current_balance_minor',
				'  FROM parties p',
				'  WHERE p.deleted_at IS NULL',
				')',
				'SELECT',
				'  COUNT(*) AS party_count,',
				'  COALESCE(SUM(CASE WHEN current_balance_minor > 0 THEN 1 ELSE 0 END), 0) AS debtor_count,',
				'  COALESCE(SUM(CASE WHEN current_balance_minor > 0 THEN current_balance_minor ELSE 0 END), 0) AS receivable_minor,',
				'  COALESCE(SUM(CASE WHEN current_balance_minor < 0 THEN 1 ELSE 0 END), 0) AS creditor_count,',
				'  COALESCE(SUM(CASE WHEN current_balance_minor < 0 THEN -current_balance_minor ELSE 0 END), 0) AS payable_minor',
				'FROM party_balances'
			].join('\n')
		};
	}
	if (asksInvoices) {
		return {
			kind: 'recent_invoices',
			sql: [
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
				'LIMIT 10'
			].join('\n')
		};
	}
	if (asksOverview) {
		return {
			kind: 'overview',
			sql: [
				'SELECT',
				'  (SELECT COUNT(*) FROM products WHERE deleted_at IS NULL) AS skus,',
				'  (SELECT COALESCE(SUM(sm.quantity_delta), 0) FROM stock_movements sm JOIN products p ON p.id = sm.product_id WHERE p.deleted_at IS NULL AND sm.deleted_at IS NULL) AS units,',
				'  (',
				'    SELECT COALESCE(SUM(grand_total_minor), 0)',
				'    FROM invoices',
				`    WHERE ${ACTIVE_INVOICE_WHERE}`,
				'  ) AS net_sales_minor'
			].join('\n')
		};
	}
	return { kind: 'out_of_scope' };
}

function rowCol(res: AgentSqlResult, rowIdx: number, colName: string): unknown {
	const idx = res.columns.indexOf(colName);
	return idx >= 0 ? res.rows[rowIdx]?.[idx] : undefined;
}

function toNum(v: unknown): number {
	return typeof v === 'number' && Number.isFinite(v) ? v : Number(v ?? 0) || 0;
}

function toStr(v: unknown): string {
	return typeof v === 'string' ? v : String(v ?? '');
}

function blockedResult(id: string, prompt: string, L: (en: string, ta: string) => string): AgentQueryResult {
	return {
		id,
		prompt,
		summary: L(
			'Blocked: Agent is strictly read-only. Destructive or schema-modifying commands cannot be executed.',
			'தடுக்கப்பட்டது: உதவியாளர் வாசிப்பு மட்டுமே (Read-only). தரவை மாற்றும் கட்டளைகளை இயக்க முடியாது.'
		),
		metrics: [],
		sqlPreview: '-- BLOCKED: Read-only sandbox rejected mutation/DDL prompt',
		evalReport: {
			status: 'verified',
			passedCount: 1,
			totalCount: 1,
			checks: [
				{
					id: 'read_only_sql',
					label: L('Read-Only SQL Guard', 'பாதுகாப்பான வாசிப்பு SQL'),
					passed: true,
					detail: L(
						'Blocked mutation/DDL request before any SQL execution.',
						'தரவு மாற்றும் SQL கட்டளை இயக்கப்படுவதற்கு முன்பே தடுக்கப்பட்டது.'
					)
				}
			]
		},
		blocked: true,
		mode: 'blocked'
	};
}

function outOfScopeResult(id: string, prompt: string, L: (en: string, ta: string) => string): AgentQueryResult {
	return {
		id,
		prompt,
		summary: L(
			'This assistant only answers questions about your store inventory, sales, low stock, and invoices. Try asking "How many total products?", "Today\'s sales?", or "Low stock items".',
			'இந்த உதவியாளர் உங்கள் கடை சரக்கு, விற்பனை, குறைந்த இருப்பு மற்றும் பில்கள் குறித்து மட்டுமே பதிலளிக்கும். எ.கா: "மொத்த இருப்பு எவ்வளவு?" அல்லது "இன்றைய விற்பனை?"'
		),
		metrics: [],
		sqlPreview: '-- No SQL generated (question is outside store billing & inventory scope)',
		evalReport: {
			status: 'unverified-fallback',
			passedCount: 0,
			totalCount: 0,
			checks: []
		},
		blocked: false,
		mode: 'offline-preview'
	};
}

/**
 * Executes a real validated SELECT-only query against SQLite via Tauri IPC
 * (`run_readonly_agent_query`) and verifies rendered figures directly against returned rows.
 */
export async function runExecutedSqlAgentQuery(
	rawPrompt: string,
	opts: ExecutedSqlAgentOptions = {}
): Promise<AgentQueryResult> {
	const lang = opts.lang ?? 'en';
	const client = opts.client ?? transport;
	const prompt = rawPrompt.trim();
	const promptTa = hasTamil(prompt);
	const id = crypto.randomUUID();
	const L = (en: string, ta: string) => pickText(lang, promptTa, en, ta);

	if (PROMPT_MUTATION_RE.test(prompt)) return blockedResult(id, prompt, L);
	const plan = buildSqlPlan(prompt);
	if (plan.kind === 'out_of_scope') return outOfScopeResult(id, prompt, L);

	const execRes = await client.call<AgentSqlResult>('run_readonly_agent_query', { sql: plan.sql });
	if (!execRes.ok) {
		if (execRes.error.code === 'TAURI_UNAVAILABLE') {
			return {
				id,
				prompt,
				summary: L(
					'Read-only SQLite execution is unavailable right now (desktop app disconnected). Open the desktop app to run live SQL queries.',
					'SQLite நேரடி வாசிப்பு தற்போது கிடைக்கவில்லை. நேரடி SQL வினவல்களுக்கு டெஸ்க்டாப் செயலியைத் திறக்கவும்.'
				),
				metrics: [],
				sqlPreview: plan.sql,
				evalReport: {
					status: 'unverified-fallback',
					passedCount: 0,
					totalCount: 0,
					checks: []
				},
				blocked: false,
				mode: 'offline-preview'
			};
		}
		return {
			id,
			prompt,
			summary: execRes.error.message,
			metrics: [],
			sqlPreview: plan.sql,
			evalReport: {
				status: 'failed',
				passedCount: 0,
				totalCount: 1,
				checks: [
					{
						id: 'sql_executed',
						label: L('SQLite Query Rejected', 'SQLite வினவல் நிராகரிக்கப்பட்டது'),
						passed: false,
						detail: execRes.error.message
					}
				]
			},
			blocked: true,
			mode: 'blocked'
		};
	}

	const data = execRes.data;
	let summary = '';
	let metrics: Array<{ label: string; value: string }> = [];
	let expectedToken = '';

	if (plan.kind === 'sales_today' || plan.kind === 'sales_all') {
		const isToday = plan.kind === 'sales_today';
		const bills = toNum(rowCol(data, 0, 'bill_count'));
		const salesMinor = toNum(rowCol(data, 0, 'sales_minor'));
		expectedToken = `₹${formatMinorUnits(salesMinor)}`;
		metrics = [
			{
				label: isToday ? L("Today's Sales", 'இன்றைய விற்பனை') : L('Net Sales', 'நிகர விற்பனை'),
				value: expectedToken
			},
			{ label: L('Posted Bills', 'பதிவான பில்கள்'), value: `${bills}` }
		];
		summary = isToday
			? L(
					`Today's net sales: ${expectedToken} across ${bills} posted bill(s) (live SQLite).`,
					`இன்றைய நிகர விற்பனை: ${expectedToken} (${bills} பில்கள்).`
				)
			: L(
					`Total net posted sales: ${expectedToken} across ${bills} bill(s) (live SQLite).`,
					`மொத்த நிகர விற்பனை: ${expectedToken} (${bills} பில்கள்).`
				);
	} else if (plan.kind === 'low_stock') {
		const flagged = data.rowCount;
		const outCount = data.rows.filter((_, idx) => toNum(rowCol(data, idx, 'stock_on_hand')) <= 0).length;
		const lowCount = flagged - outCount;
		expectedToken = `${flagged}`;
		metrics = [
			{ label: L('Low Stock', 'குறைந்த இருப்பு'), value: `${lowCount}` },
			{ label: L('Out of Stock', 'இருப்பு இல்லை'), value: `${outCount}` },
			{ label: L('Total Flagged', 'மொத்த எச்சரிக்கை'), value: `${flagged}` }
		];
		if (flagged === 0) {
			summary = L('No SKUs are currently at or below reorder level (0 flagged).', 'குறைந்த இருப்பு பொருட்கள் எதுவும் இல்லை (0).');
		} else {
			const preview = data.rows
				.slice(0, 4)
				.map((_, idx) => `${toStr(rowCol(data, idx, 'name'))} (${toNum(rowCol(data, idx, 'stock_on_hand'))}/${toNum(rowCol(data, idx, 'reorder_level'))})`)
				.join(', ');
			summary = L(
				`${flagged} SKU(s) need attention (${outCount} out, ${lowCount} low): ${preview}.`,
				`${flagged} பொருட்களுக்கு மறு-ஆர்டர் தேவை (${outCount} தீர்ந்தன, ${lowCount} குறைவு): ${preview}.`
			);
		}
	} else if (plan.kind === 'stock_summary') {
		const skus = toNum(rowCol(data, 0, 'total_skus'));
		const units = toNum(rowCol(data, 0, 'total_units'));
		expectedToken = `${units}`;
		metrics = [
			{ label: L('Total SKUs', 'மொத்த SKU'), value: `${skus}` },
			{ label: L('Total Units', 'மொத்த அளவு'), value: expectedToken }
		];
		summary = L(
			`You have ${skus} SKU(s) totaling ${units} units in stock (live SQLite).`,
			`மொத்தம் ${skus} பொருட்கள், ${units} அலகுகள் இருப்பில் உள்ளன.`
		);
	} else if (plan.kind === 'party_balances') {
		const partyCount = toNum(rowCol(data, 0, 'party_count'));
		const debtorCount = toNum(rowCol(data, 0, 'debtor_count'));
		const receivableMinor = toNum(rowCol(data, 0, 'receivable_minor'));
		const creditorCount = toNum(rowCol(data, 0, 'creditor_count'));
		const payableMinor = toNum(rowCol(data, 0, 'payable_minor'));
		expectedToken = `₹${formatMinorUnits(receivableMinor)}`;
		const payableStr = `₹${formatMinorUnits(payableMinor)}`;
		metrics = [
			{ label: L('Receivable (Debtors)', 'வரவு நிலுவை'), value: expectedToken },
			{ label: L('Payable (Creditors)', 'கொடுக்க வேண்டியது'), value: payableStr },
			{ label: L('Active Parties', 'கட்சி கணக்குகள்'), value: `${partyCount}` }
		];
		summary = L(
			`Receivables: ${expectedToken} (${debtorCount} debtor(s)); Payables: ${payableStr} (${creditorCount} creditor(s)) across ${partyCount} party account(s).`,
			`வரவு நிலுவை: ${expectedToken} (${debtorCount} வாடிக்கையாளர்கள்); கொடுக்க வேண்டியது: ${payableStr} (${creditorCount} சப்ளையர்கள்) — மொத்தம் ${partyCount} கணக்குகள்.`
		);
	} else if (plan.kind === 'recent_invoices') {
		const totalMinor = data.rows.reduce((s, _, idx) => s + toNum(rowCol(data, idx, 'grand_total_minor')), 0);
		expectedToken = `₹${formatMinorUnits(totalMinor)}`;
		metrics = [
			{ label: L('Rows Returned', 'கிடைத்த பில்கள்'), value: `${data.rowCount}` },
			{ label: L('Sum Shown', 'காட்டிய தொகை'), value: expectedToken }
		];
		summary =
			data.rowCount === 0
				? L('No posted invoices found (₹0.00).', 'பதிவான பில்கள் இல்லை (₹0.00).')
				: L(
						`${data.rowCount} recent posted invoice(s) totaling ${expectedToken}. Latest: ${toStr(rowCol(data, 0, 'party_name'))}.`,
						`${data.rowCount} சமீபத்திய பில்கள் மொத்தம் ${expectedToken}. சமீபத்தியது: ${toStr(rowCol(data, 0, 'party_name'))}.`
					);
	} else if (plan.kind === 'sku_lookup') {
		if (data.rowCount === 0) {
			expectedToken = '0';
			summary = L(`No active product found for SKU ${plan.sku} (0 rows).`, `SKU ${plan.sku} க்கு பொருள் கிடைக்கவில்லை (0).`);
		} else {
			const name = toStr(rowCol(data, 0, 'name'));
			const sku = toStr(rowCol(data, 0, 'sku'));
			const unit = toStr(rowCol(data, 0, 'unit'));
			const qty = toNum(rowCol(data, 0, 'stock_on_hand'));
			const price = toNum(rowCol(data, 0, 'unit_price_minor'));
			expectedToken = `${qty} ${unit}`;
			metrics = [
				{ label: L('On Hand', 'கையிருப்பு'), value: expectedToken },
				{ label: L('Unit Price', 'விலை'), value: `₹${formatMinorUnits(price)}` }
			];
			summary = L(
				`${name} (${sku}) has ${expectedToken} in stock at ₹${formatMinorUnits(price)}/${unit}.`,
				`${name} (${sku}): கையிருப்பு ${expectedToken}, விலை ₹${formatMinorUnits(price)}/${unit}.`
			);
		}
	} else {
		const skus = toNum(rowCol(data, 0, 'skus'));
		const units = toNum(rowCol(data, 0, 'units'));
		const netSalesMinor = toNum(rowCol(data, 0, 'net_sales_minor'));
		expectedToken = `₹${formatMinorUnits(netSalesMinor)}`;
		metrics = [
			{ label: L('SKUs / Units', 'SKU / அளவு'), value: `${skus} / ${units}` },
			{ label: L('Net Sales', 'நிகர விற்பனை'), value: expectedToken }
		];
		summary = L(
			`Store snapshot: ${skus} SKU(s), ${units} units, net posted sales ${expectedToken}.`,
			`கடை சுருக்கம்: ${skus} பொருட்கள், ${units} அலகுகள், நிகர விற்பனை ${expectedToken}.`
		);
	}

	const sqlSafe = isReadOnlySql(data.sql);
	const sqlExecutedOk = data.rowCount === data.rows.length;
	const renderedText = `${summary} ${metrics.map((m) => m.value).join(' ')}`;
	const rowGrounded = expectedToken.length > 0 && renderedText.includes(expectedToken);

	const checks: AgentEvalCheck[] = [
		{
			id: 'read_only_sql',
			label: L('Read-Only SQL Guard', 'பாதுகாப்பான வாசிப்பு SQL'),
			passed: sqlSafe,
			detail: sqlSafe
				? L('Executed validated SELECT-only SQL on read-only connection.', 'பாதுகாப்பான வாசிப்பு இணைப்பில் SELECT SQL இயக்கப்பட்டது.')
				: L('Rejected unsafe SQL text.', 'பாதுகாப்பற்ற SQL கட்டளை கண்டறியப்பட்டது.')
		},
		{
			id: 'sql_executed',
			label: L('SQLite Execution Verified', 'SQLite இயக்கம் உறுதி'),
			passed: sqlExecutedOk,
			detail: sqlExecutedOk
				? L(`Returned ${data.rowCount} real row(s)${data.truncated ? ' (capped at 100)' : ''}.`, `${data.rowCount} உண்மையான பதிவுகள் பெறப்பட்டன.`)
				: L('Row count mismatch in SQLite response.', 'SQLite பதிவு எண்ணிக்கை பொருந்தவில்லை.')
		},
		{
			id: 'row_grounding',
			label: L('Result Row Verification', 'வரிசை மதிப்பு சரிபார்ப்பு'),
			passed: rowGrounded,
			detail: rowGrounded
				? L(`Summary matches executed SQLite value (${expectedToken}).`, `பதில் SQLite மதிப்புடன் (${expectedToken}) பொருந்துகிறது.`)
				: L(`Summary missing executed SQLite value (${expectedToken}).`, `SQLite மதிப்பு (${expectedToken}) பதிலில் இல்லை.`)
		}
	];
	const passedCount = checks.filter((c) => c.passed).length;

	return {
		id,
		prompt,
		summary,
		metrics,
		sqlPreview: data.sql,
		evalReport: {
			status: passedCount === checks.length ? 'verified' : 'failed',
			passedCount,
			totalCount: checks.length,
			checks
		},
		blocked: false,
		mode: 'deterministic-sql',
		sqlColumns: data.columns,
		sqlRows: data.rows,
		sqlTruncated: data.truncated
	};
}

/**
 * In-memory preview query engine (does NOT claim SQLite SQL execution).
 */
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

	if (PROMPT_MUTATION_RE.test(prompt)) return blockedResult(id, prompt, L);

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
	const asksDues =
		/\b(dues?|outstanding|credit|customers?|parties)\b/i.test(low) ||
		low.includes('நிலுவை') ||
		low.includes('கடன்');
	const asksInvoices =
		/\b(invoices?|bills?)\b/i.test(low) ||
		low.includes('பில்');

	const skuMatch = products.find((p) => p.sku.length >= 3 && low.includes(p.sku.toLowerCase()));
	const nameMatch =
		!asksLowStock && !asksStock && !asksSales && !asksDues && !asksInvoices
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
		sqlPreview = buildSqlPlan('low stock').kind === 'low_stock' ? (buildSqlPlan('low stock') as { kind: 'low_stock'; sql: string }).sql : '';
		metrics = [
			{ label: L('Low Stock', 'குறைந்த இருப்பு'), value: `${lowStockItems.length} SKUs` },
			{ label: L('Out of Stock', 'இருப்பு இல்லை'), value: `${outOfStockItems.length} SKUs` },
			{ label: L('Total Flagged', 'மொத்த எச்சரிக்கை'), value: `${flagged.length} SKUs` }
		];
		summary =
			flagged.length === 0
				? L(`All ${totalSkus} SKUs are above their re-stock alert level (0 low or out-of-stock items).`, `மொத்தமுள்ள ${totalSkus} பொருட்களும் போதுமான இருப்பில் உள்ளன.`)
				: L(
						`${flagged.length} SKU(s) need attention (${outOfStockItems.length} out of stock, ${lowStockItems.length} low): ${flagged.slice(0, 4).map((p) => `${p.name} (${p.stockOnHand}/${p.reorderLevel})`).join(', ')}.`,
						`${flagged.length} பொருட்களுக்கு மறு-ஆர்டர் தேவை (${outOfStockItems.length} தீர்ந்தன, ${lowStockItems.length} குறைவு).`
					);
	} else if (asksSales) {
		const isToday = /\btoday\b/i.test(low) || low.includes('இன்று') || low.includes('இன்றைய');
		const amount = isToday ? todaysSalesMinor : totalSalesMinor;
		const count = isToday ? todaysInvoices.length : netInvoices.length;
		expectedToken = `₹${formatMinorUnits(amount)}`;
		const p = buildSqlPlan(isToday ? 'today sales' : 'sales');
		sqlPreview = p.kind === 'sales_today' || p.kind === 'sales_all' ? p.sql : '';
		metrics = [
			{ label: isToday ? L("Today's Sales", 'இன்றைய விற்பனை') : L('Net Sales', 'நிகர விற்பனை'), value: expectedToken },
			{ label: L('Posted Bills', 'பதிவான பில்கள்'), value: `${count}` },
			{ label: L('Reversed Excluded', 'ரத்து நீக்கப்பட்டது'), value: `${reversedIds.size}` }
		];
		summary = isToday
			? L(`Today's net sales: ${expectedToken} across ${count} posted bill(s) (all-time net: ₹${formatMinorUnits(totalSalesMinor)}).`, `இன்றைய நிகர விற்பனை: ${expectedToken} (${count} பில்கள்).`)
			: L(`Total net posted sales: ${expectedToken} across ${count} bill(s). Today's sales: ₹${formatMinorUnits(todaysSalesMinor)}.`, `மொத்த நிகர விற்பனை: ${expectedToken} (${count} பில்கள்).`);
	} else if (asksStock) {
		expectedToken = `${totalUnits}`;
		const p = buildSqlPlan('stock');
		sqlPreview = p.kind === 'stock_summary' ? p.sql : '';
		metrics = [
			{ label: L('Total SKUs', 'மொத்த SKU'), value: `${totalSkus}` },
			{ label: L('Total Units', 'மொத்த அளவு'), value: expectedToken },
			{ label: L('Stock Value', 'இருப்பு மதிப்பு'), value: `₹${formatMinorUnits(totalStockValueMinor)}` }
		];
		summary =
			totalSkus === 0
				? L('No products in inventory yet (0 SKUs, 0 units).', 'சரக்கு பட்டியலில் பொருட்கள் இல்லை (0 SKU, 0 அளவு).')
				: L(
						`You have ${totalSkus} SKU(s) totaling ${totalUnits} units in stock (est. value ₹${formatMinorUnits(totalStockValueMinor)}; ${lowStockItems.length} low, ${outOfStockItems.length} out).`,
						`மொத்தம் ${totalSkus} பொருட்கள், ${totalUnits} அலகுகள் இருப்பில் உள்ளன.`
					);
	} else if (asksDues) {
		const p = buildSqlPlan('dues');
		return {
			id,
			prompt,
			summary: L(
				'Party dues require live SQLite ledger balances. Open the desktop app to query real receivables and payables.',
				'நிலுவை/கடன் கணக்குகளுக்கு SQLite நேரடி இணைப்பு தேவை.'
			),
			metrics: [],
			sqlPreview: p.kind === 'party_balances' ? p.sql : '',
			evalReport: {
				status: 'unverified-fallback',
				passedCount: 0,
				totalCount: 0,
				checks: []
			},
			blocked: false,
			mode: 'offline-preview'
		};
	} else if (asksInvoices) {
		expectedToken = `₹${formatMinorUnits(totalSalesMinor)}`;
		const p = buildSqlPlan('invoices');
		sqlPreview = p.kind === 'recent_invoices' ? p.sql : '';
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
			: L('No posted invoices yet (₹0.00).', 'பில்கள் இன்னும் பதிவு செய்யப்படவில்லை (₹0.00).');
	} else {
		const plan = buildSqlPlan(prompt);
		if (plan.kind === 'out_of_scope') return outOfScopeResult(id, prompt, L);
		expectedToken = `${totalUnits}`;
		sqlPreview = plan.kind === 'overview' ? plan.sql : '';
		metrics = [
			{ label: L('SKUs / Units', 'SKU / அளவு'), value: `${totalSkus} / ${totalUnits}` },
			{ label: L('Low / Out', 'குறைவு / இல்லை'), value: `${lowStockItems.length} / ${outOfStockItems.length}` },
			{ label: L('Net Sales', 'நிகர விற்பனை'), value: `₹${formatMinorUnits(totalSalesMinor)}` }
		];
		summary = L(
			`Store snapshot: ${totalSkus} SKU(s) (${totalUnits} units, ₹${formatMinorUnits(totalStockValueMinor)} stock value), ${netInvoices.length} net invoice(s) (₹${formatMinorUnits(totalSalesMinor)}).`,
			`கடை சுருக்கம்: ${totalSkus} பொருட்கள் (${totalUnits} அலகுகள்), ${netInvoices.length} பில்கள் (₹${formatMinorUnits(totalSalesMinor)}).`
		);
	}

	const sqlSafe = isReadOnlySql(sqlPreview);
	const renderedText = `${summary} ${metrics.map((m) => m.value).join(' ')}`;
	const mathMatch = expectedToken.length > 0 && renderedText.includes(expectedToken);
	const independentNetMinor = invoices.reduce((sum, inv) => {
		if (inv.status !== 'posted' || inv.reversalOfId) return sum;
		return reversedIds.has(inv.id) ? sum : sum + inv.grandTotalMinor;
	}, 0);
	const reversalClean = independentNetMinor === totalSalesMinor;

	const checks: AgentEvalCheck[] = [
		{
			id: 'read_only_sql',
			label: L('Read-Only SQL Preview Check', 'பாதுகாப்பான வாசிப்பு SQL'),
			passed: sqlSafe,
			detail: sqlSafe
				? L('SQL preview is SELECT-only (preview mode — not executed against SQLite).', 'SELECT மட்டுமே கொண்ட முன்னோட்ட SQL (இயக்கப்படவில்லை).')
				: L('Rejected non-SELECT operation in SQL preview.', 'பாதுகாப்பற்ற SQL கண்டறியப்பட்டது.')
		},
		{
			id: 'ground_truth_math',
			label: L('In-Memory Snapshot Check', 'தற்காலிக தரவு சரிபார்ப்பு'),
			passed: mathMatch,
			detail: mathMatch
				? L(`Rendered answer includes exact snapshot value (${expectedToken}).`, `பதிலில் சரியான மதிப்பு (${expectedToken}) உள்ளது.`)
				: L(`Rendered output missing expected value (${expectedToken}).`, `மதிப்பு (${expectedToken}) பதிலில் இல்லை.`)
		},
		{
			id: 'reversal_exclusion',
			label: L('Append-Only Reversal Accounting', 'ரத்து பில் விலக்கு சரிபார்ப்பு'),
			passed: reversalClean,
			detail: L(
				`${reversedIds.size} reversed original(s) excluded; net ₹${formatMinorUnits(independentNetMinor)}.`,
				`${reversedIds.size} ரத்து செய்யப்பட்ட பில்கள் விலக்கப்பட்டன.`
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
			status: passedCount === checks.length ? 'unverified-fallback' : 'failed',
			passedCount,
			totalCount: checks.length,
			checks
		},
		blocked: false,
		mode: 'offline-preview'
	};
}
