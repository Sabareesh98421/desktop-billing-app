import { AppError, tryAsync, type Result } from '../errors';

export type CacheDomain =
	| 'products'
	| 'invoices'
	| 'parties'
	| 'partyBalances'
	| 'stockMovements'
	| 'taxSettings'
	| 'authStatus'
	| 'printers';

export type RequestLifecycle = 'idle' | 'pending' | 'ready' | 'error' | 'rate-limited';

export interface RequestStateSnapshot {
	readonly requestKey: string;
	readonly status: RequestLifecycle;
	readonly tabId: string;
	readonly waitingTabIds: readonly string[];
	readonly revision: number;
	readonly updatedAt: number;
	readonly errorCode?: string;
}

export interface QueryCacheOptions {
	defaultTtlMs?: number;
	maxConcurrent?: number;
	rateLimitPer10s?: number;
	heavyRateLimitPer10s?: number;
	rateWindowMs?: number;
	circuitFailureThreshold?: number;
	circuitCooldownMs?: number;
	now?: () => number;
}

export interface GetOrFetchOptions {
	tabId?: string;
	key?: string;
	ttlMs?: number;
	force?: boolean;
	rateLimitPer10s?: number;
}

export interface RunMutationOptions {
	tabId?: string;
	idempotencyKey?: string;
	invalidate?: readonly CacheDomain[];
	rateLimitPer10s?: number;
}

interface CacheEntry { domain: CacheDomain; value: unknown; revision: number; updatedAt: number; }
interface InFlightEntry { promise: Promise<Result<unknown>>; waitingTabs: Set<string>; revision: number; }

const DEFAULT_TAB_ID = 'tab-main';
const DEFAULT_TTL_MS = 15_000;
const MAX_CONCURRENT_REQUESTS = 20;
const RATE_WINDOW_MS = 10_000;
const STANDARD_READ_LIMIT = 40;
const HEAVY_READ_LIMIT = 6;
const DEFAULT_MUTATION_LIMIT = 20;
const CIRCUIT_FAILURE_THRESHOLD = 4;
const CIRCUIT_COOLDOWN_MS = 5_000;
const MAX_TRACKED_RATE_KEYS = 256;
const HEAVY_DOMAINS: ReadonlySet<CacheDomain> = new Set(['printers']);

export function createQueryCache(options: QueryCacheOptions = {}) {
	const defaultTtlMs = options.defaultTtlMs ?? DEFAULT_TTL_MS;
	const maxConcurrent = options.maxConcurrent ?? MAX_CONCURRENT_REQUESTS;
	const standardReadLimit = options.rateLimitPer10s ?? STANDARD_READ_LIMIT;
	const heavyReadLimit = options.heavyRateLimitPer10s ?? HEAVY_READ_LIMIT;
	const rateWindowMs = options.rateWindowMs ?? RATE_WINDOW_MS;
	const circuitThreshold = options.circuitFailureThreshold ?? CIRCUIT_FAILURE_THRESHOLD;
	const circuitCooldownMs = options.circuitCooldownMs ?? CIRCUIT_COOLDOWN_MS;
	const now = options.now ?? (() => Date.now());

	let activeTabId = $state(DEFAULT_TAB_ID);
	let activeCount = 0;
	const domainRevision = new Map<CacheDomain, number>();
	const entries = new Map<string, CacheEntry>();
	const inFlight = new Map<string, InFlightEntry>();
	const pendingMutations = new Set<string>();
	const states = new Map<string, RequestStateSnapshot>();
	const callTimestamps = new Map<string, number[]>();
	const failureCounts = new Map<string, number>();
	const circuitOpenUntil = new Map<string, number>();

	function setState(
		requestKey: string, status: RequestLifecycle, tabId: string,
		waitingTabIds: readonly string[], revision: number, errorCode?: string
	): void {
		states.set(requestKey, {
			requestKey, status, tabId, waitingTabIds: [...waitingTabIds], revision, updatedAt: now(),
			...(errorCode !== undefined ? { errorCode } : {})
		});
	}

	function rejectLimited(key: string, tabId: string, rev: number, msg: string): Result<never> {
		setState(key, 'rate-limited', tabId, [tabId], rev, 'RATE_LIMITED');
		return { ok: false, error: new AppError('RATE_LIMITED', msg, 429) };
	}

	function allowCall(rateKey: string, limit: number): boolean {
		const current = now();
		const cutoff = current - rateWindowMs;
		const existing = (callTimestamps.get(rateKey) ?? []).filter((ts) => ts > cutoff);
		if (existing.length >= limit) {
			callTimestamps.set(rateKey, existing);
			return false;
		}
		if (callTimestamps.size >= MAX_TRACKED_RATE_KEYS && !callTimestamps.has(rateKey)) {
			for (const [key, list] of callTimestamps) {
				if (list.every((ts) => ts <= cutoff)) callTimestamps.delete(key);
			}
			if (callTimestamps.size >= MAX_TRACKED_RATE_KEYS) return false;
		}
		existing.push(current);
		callTimestamps.set(rateKey, existing);
		return true;
	}

	function invalidate(domains: readonly CacheDomain[]): void {
		for (const domain of domains) {
			domainRevision.set(domain, (domainRevision.get(domain) ?? 0) + 1);
			for (const [key, entry] of entries) {
				if (entry.domain === domain) entries.delete(key);
			}
		}
	}

	function getRequestState(requestKey: string): RequestStateSnapshot {
		const s = states.get(requestKey);
		if (!s) return { requestKey, status: 'idle', tabId: activeTabId, waitingTabIds: [], revision: 0, updatedAt: 0 };
		return { ...s, waitingTabIds: [...s.waitingTabIds] };
	}

	function getOrFetch<T>(domain: CacheDomain, fetcher: () => Promise<Result<T>>, opts?: GetOrFetchOptions): Promise<Result<T>> {
		const tabId = opts?.tabId ?? activeTabId;
		const requestKey = opts?.key ? `${domain}:${opts.key}` : domain;
		const ttlMs = opts?.ttlMs ?? defaultTtlMs;
		const force = Boolean(opts?.force);
		const revision = domainRevision.get(domain) ?? 0;

		const existingFlight = inFlight.get(requestKey);
		if (existingFlight && !force && existingFlight.revision === revision) {
			existingFlight.waitingTabs.add(tabId);
			const prev = states.get(requestKey);
			setState(requestKey, 'pending', prev?.tabId ?? tabId, Array.from(existingFlight.waitingTabs), revision);
			return existingFlight.promise as Promise<Result<T>>;
		}
		if (!force) {
			const cached = entries.get(requestKey);
			if (cached && cached.revision === revision && now() - cached.updatedAt < ttlMs) {
				return Promise.resolve({ ok: true, data: cached.value as T });
			}
			if (now() < (circuitOpenUntil.get(requestKey) ?? 0)) {
				return Promise.resolve(rejectLimited(requestKey, tabId, revision, 'Request temporarily paused after repeated failures.'));
			}
		}
		if (activeCount >= maxConcurrent) {
			return Promise.resolve(rejectLimited(requestKey, tabId, revision, 'Too many requests in flight. Please wait a moment.'));
		}
		const limit = opts?.rateLimitPer10s ?? (HEAVY_DOMAINS.has(domain) ? heavyReadLimit : standardReadLimit);
		if (!allowCall(`read:${requestKey}`, limit)) {
			return Promise.resolve(rejectLimited(requestKey, tabId, revision, 'Too many requests. Please slow down.'));
		}

		const waitingTabs = new Set<string>([tabId]);
		activeCount += 1;
		setState(requestKey, 'pending', tabId, [tabId], revision);
		const flightEntry: InFlightEntry = { promise: Promise.resolve({ ok: false, error: new AppError('INTERNAL_ERROR', 'Uninitialized', 500) }), waitingTabs, revision };

		const promise = tryAsync(() => fetcher(), `Request "${requestKey}" failed`, 'IPC_ERROR').then((wrapped): Result<T> => {
			activeCount = Math.max(0, activeCount - 1);
			const isActiveFlight = inFlight.get(requestKey) === flightEntry;
			if (isActiveFlight) inFlight.delete(requestKey);
			const res: Result<T> = wrapped.ok ? wrapped.data : wrapped;
			if (!isActiveFlight || (domainRevision.get(domain) ?? 0) !== revision) return res;

			const finalTabs = Array.from(waitingTabs);
			if (res.ok) {
				failureCounts.delete(requestKey);
				circuitOpenUntil.delete(requestKey);
				entries.set(requestKey, { domain, value: res.data, revision, updatedAt: now() });
				setState(requestKey, 'ready', tabId, finalTabs, revision);
				return res;
			}
			const failures = (failureCounts.get(requestKey) ?? 0) + 1;
			failureCounts.set(requestKey, failures);
			if (failures >= circuitThreshold) circuitOpenUntil.set(requestKey, now() + circuitCooldownMs);
			setState(requestKey, 'error', tabId, finalTabs, revision, res.error.code);
			return res;
		});

		flightEntry.promise = promise as Promise<Result<unknown>>;
		inFlight.set(requestKey, flightEntry);
		return promise;
	}

	async function runMutation<T>(command: string, fn: () => Promise<Result<T>>, opts?: RunMutationOptions): Promise<Result<T>> {
		const tabId = opts?.tabId ?? activeTabId;
		const key = opts?.idempotencyKey ? `${command}:${tabId}:${opts.idempotencyKey}` : `${command}:${tabId}`;
		if (pendingMutations.has(key)) {
			return { ok: false, error: new AppError('REQUEST_IN_FLIGHT', 'This action is already in progress.', 409) };
		}
		if (activeCount >= maxConcurrent) return rejectLimited(key, tabId, 0, 'Too many requests in flight. Please wait a moment.');
		if (!allowCall(`mutation:${command}`, opts?.rateLimitPer10s ?? DEFAULT_MUTATION_LIMIT)) {
			return rejectLimited(key, tabId, 0, 'Too many actions submitted. Please slow down.');
		}
		pendingMutations.add(key);
		activeCount += 1;
		setState(key, 'pending', tabId, [tabId], 0);
		const wrapped = await tryAsync(() => fn(), `Action "${command}" failed`, 'IPC_ERROR');
		pendingMutations.delete(key);
		activeCount = Math.max(0, activeCount - 1);
		const res: Result<T> = wrapped.ok ? wrapped.data : wrapped;
		if (res.ok) {
			setState(key, 'ready', tabId, [tabId], 0);
			if (opts?.invalidate?.length) invalidate(opts.invalidate);
			return res;
		}
		setState(key, 'error', tabId, [tabId], 0, res.error.code);
		return res;
	}

	return {
		getActiveTabId: () => activeTabId,
		setActiveTabId: (tabId: string) => { const clean = tabId.trim(); if (clean) activeTabId = clean; },
		getOrFetch, runMutation, invalidate, getRequestState,
		reset: () => {
			activeTabId = DEFAULT_TAB_ID; activeCount = 0;
			domainRevision.clear(); entries.clear(); inFlight.clear(); pendingMutations.clear();
			states.clear(); callTimestamps.clear(); failureCounts.clear(); circuitOpenUntil.clear();
		}
	};
}

export const queryCache = createQueryCache();
