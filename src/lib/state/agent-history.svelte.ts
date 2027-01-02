import type { AgentQueryResult } from '$lib/features/agent/engine';
import { loadValidatedState, saveValidatedState } from '$lib/state/persist';

const STORAGE_KEY = 'desktop-billing:state:v1:agent-history';
export const MAX_AGENT_HISTORY = 30;
export const MAX_PERSISTED_SQL_ROWS = 20;
const VALID_MODES = new Set(['local-llm-sql', 'deterministic-sql', 'offline-preview', 'blocked']);

export interface AgentHistoryEntry extends AgentQueryResult {
	sqlOpen: boolean;
	evalOpen: boolean;
	pinned: boolean;
}

function isValidEntry(raw: unknown): raw is AgentHistoryEntry {
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return false;
	const item = raw as Record<string, unknown>;
	const report = item.evalReport as Record<string, unknown> | null;
	return (
		typeof item.id === 'string' &&
		item.id.length > 0 &&
		typeof item.prompt === 'string' &&
		typeof item.summary === 'string' &&
		typeof item.sqlPreview === 'string' &&
		typeof item.blocked === 'boolean' &&
		Array.isArray(item.metrics) &&
		typeof report === 'object' &&
		report !== null &&
		Array.isArray(report.checks) &&
		typeof report.status === 'string'
	);
}

function validateHistory(raw: unknown): AgentHistoryEntry[] | null {
	if (!Array.isArray(raw)) return null;
	return raw
		.filter(isValidEntry)
		.map((item) => ({
			...item,
			mode: VALID_MODES.has(item.mode) ? item.mode : item.blocked ? 'blocked' : 'offline-preview',
			sqlOpen: Boolean(item.sqlOpen),
			evalOpen: Boolean(item.evalOpen),
			pinned: Boolean(item.pinned)
		}))
		.slice(0, MAX_AGENT_HISTORY);
}

const storeState = $state<{ entries: AgentHistoryEntry[]; hydrated: boolean }>({
	entries: [],
	hydrated: false
});

function trimEntryForStorage(entry: AgentHistoryEntry): AgentHistoryEntry {
	if (!Array.isArray(entry.sqlRows) || entry.sqlRows.length <= MAX_PERSISTED_SQL_ROWS) {
		return entry;
	}
	return {
		...entry,
		sqlRows: entry.sqlRows.slice(0, MAX_PERSISTED_SQL_ROWS),
		sqlTruncated: true
	};
}

function persist(): void {
	saveValidatedState(
		STORAGE_KEY,
		storeState.entries.slice(0, MAX_AGENT_HISTORY).map(trimEntryForStorage)
	);
}

export const agentHistoryStore = {
	get entries(): AgentHistoryEntry[] {
		return storeState.entries;
	},
	get pinned(): AgentHistoryEntry[] {
		return storeState.entries.filter((e) => e.pinned);
	},
	hydrate(force = false): void {
		if (storeState.hydrated && !force) return;
		storeState.entries = loadValidatedState<AgentHistoryEntry[]>(STORAGE_KEY, validateHistory, []);
		storeState.hydrated = true;
	},
	add(result: AgentQueryResult): void {
		if (!storeState.hydrated) this.hydrate();
		storeState.entries = [
			{ ...result, sqlOpen: false, evalOpen: false, pinned: false },
			...storeState.entries
		].slice(0, MAX_AGENT_HISTORY);
		persist();
	},
	toggleSql(id: string): void {
		storeState.entries = storeState.entries.map((h) => (h.id === id ? { ...h, sqlOpen: !h.sqlOpen } : h));
		persist();
	},
	toggleEval(id: string): void {
		storeState.entries = storeState.entries.map((h) => (h.id === id ? { ...h, evalOpen: !h.evalOpen } : h));
		persist();
	},
	togglePin(id: string): void {
		storeState.entries = storeState.entries.map((h) => (h.id === id ? { ...h, pinned: !h.pinned } : h));
		persist();
	},
	clear(): void {
		storeState.entries = [];
		persist();
	}
};
