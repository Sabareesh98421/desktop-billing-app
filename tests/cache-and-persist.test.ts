import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError, type Result } from '../src/lib/errors';
import { createQueryCache } from '../src/lib/state/cache.svelte';
import { BULK_IMPORT_RATE_LIMIT } from '../src/lib/features/inventory';
import {
	clearPageState,
	loadValidatedState,
	savePageStateDebounced,
	saveValidatedState
} from '../src/lib/state/persist';

function createDeferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((res) => {
		resolve = res;
	});
	return { promise, resolve };
}

function stubStorage(overrides?: Partial<Storage>) {
	const store = new Map<string, string>();
	const localStorage: Storage = {
		get length() {
			return store.size;
		},
		clear: () => store.clear(),
		getItem: (k: string) => store.get(k) ?? null,
		key: (i: number) => Array.from(store.keys())[i] ?? null,
		removeItem: (k: string) => {
			store.delete(k);
		},
		setItem: (k: string, v: string) => {
			store.set(k, v);
		},
		...overrides
	};
	vi.stubGlobal('window', { localStorage });
	return store;
}

describe('QueryCache tab-aware deduplication, TTL, invalidation & DoS guards (Issue #76)', () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('deduplicates concurrent reads across tabs and tracks waitingTabIds', async () => {
		const cache = createQueryCache();
		expect(cache.getActiveTabId()).toBe('tab-main');
		cache.setActiveTabId('tab-1');
		expect(cache.getActiveTabId()).toBe('tab-1');

		const deferred = createDeferred<Result<string[]>>();
		const fetcher = vi.fn(() => deferred.promise);

		const p1 = cache.getOrFetch('products', fetcher, { tabId: 'tab-1' });
		const p2 = cache.getOrFetch('products', fetcher, { tabId: 'tab-2' });

		expect(p1).toBe(p2);
		expect(fetcher).toHaveBeenCalledTimes(1);
		expect(cache.getRequestState('products')).toMatchObject({
			requestKey: 'products',
			status: 'pending',
			tabId: 'tab-1',
			waitingTabIds: ['tab-1', 'tab-2']
		});

		deferred.resolve({ ok: true, data: ['pipe', 'valve'] });
		const [r1, r2] = await Promise.all([p1, p2]);
		expect(r1).toEqual({ ok: true, data: ['pipe', 'valve'] });
		expect(r2).toEqual({ ok: true, data: ['pipe', 'valve'] });
		expect(cache.getRequestState('products')).toMatchObject({
			status: 'ready',
			waitingTabIds: ['tab-1', 'tab-2']
		});
	});

	it('serves fresh cache within TTL and refetches after invalidate or expiry', async () => {
		let nowMs = 1_000;
		const cache = createQueryCache({ defaultTtlMs: 5_000, now: () => nowMs });
		const fetcher = vi
			.fn<() => Promise<Result<number>>>()
			.mockResolvedValueOnce({ ok: true, data: 1 })
			.mockResolvedValueOnce({ ok: true, data: 2 })
			.mockResolvedValueOnce({ ok: true, data: 3 });

		expect(await cache.getOrFetch('products', fetcher)).toEqual({ ok: true, data: 1 });
		nowMs += 4_999;
		expect(await cache.getOrFetch('products', fetcher)).toEqual({ ok: true, data: 1 });
		expect(fetcher).toHaveBeenCalledTimes(1);

		cache.invalidate(['products']);
		expect(await cache.getOrFetch('products', fetcher)).toEqual({ ok: true, data: 2 });
		expect(fetcher).toHaveBeenCalledTimes(2);

		nowMs += 5_000;
		expect(await cache.getOrFetch('products', fetcher)).toEqual({ ok: true, data: 3 });
		expect(fetcher).toHaveBeenCalledTimes(3);
	});

	it('blocks concurrent duplicate runMutation calls with REQUEST_IN_FLIGHT (409) and invalidates on success', async () => {
		const cache = createQueryCache();
		const readFetcher = vi
			.fn<() => Promise<Result<string>>>()
			.mockResolvedValueOnce({ ok: true, data: 'old' })
			.mockResolvedValueOnce({ ok: true, data: 'new' });

		expect(await cache.getOrFetch('invoices', readFetcher)).toEqual({ ok: true, data: 'old' });

		const deferred = createDeferred<Result<{ id: string }>>();
		const mutate = vi.fn(() => deferred.promise);

		const m1 = cache.runMutation('create_invoice', mutate, {
			tabId: 'tab-1',
			idempotencyKey: 'k1',
			invalidate: ['invoices']
		});
		const m2 = await cache.runMutation('create_invoice', mutate, {
			tabId: 'tab-1',
			idempotencyKey: 'k1',
			invalidate: ['invoices']
		});

		expect(m2.ok).toBe(false);
		if (!m2.ok) {
			expect(m2.error.code).toBe('REQUEST_IN_FLIGHT');
			expect(m2.error.status).toBe(409);
		}
		expect(mutate).toHaveBeenCalledTimes(1);

		deferred.resolve({ ok: true, data: { id: 'inv-1' } });
		expect(await m1).toEqual({ ok: true, data: { id: 'inv-1' } });
		expect(await cache.getOrFetch('invoices', readFetcher)).toEqual({ ok: true, data: 'new' });
		expect(readFetcher).toHaveBeenCalledTimes(2);
	});

	it('enforces sliding-window rate limits and marks request state rate-limited', async () => {
		let nowMs = 0;
		const cache = createQueryCache({ rateLimitPer10s: 2, now: () => nowMs });
		const fetcher = vi.fn(async (): Promise<Result<number>> => ({ ok: true, data: 42 }));

		expect((await cache.getOrFetch('parties', fetcher, { force: true })).ok).toBe(true);
		nowMs += 1_000;
		expect((await cache.getOrFetch('parties', fetcher, { force: true })).ok).toBe(true);

		const blocked = await cache.getOrFetch('parties', fetcher, { force: true });
		expect(blocked.ok).toBe(false);
		if (!blocked.ok) {
			expect(blocked.error.code).toBe('RATE_LIMITED');
			expect(blocked.error.status).toBe(429);
		}
		expect(cache.getRequestState('parties').status).toBe('rate-limited');
		expect(fetcher).toHaveBeenCalledTimes(2);

		nowMs += 10_000;
		expect((await cache.getOrFetch('parties', fetcher, { force: true })).ok).toBe(true);
	});

	it('opens circuit breaker after consecutive failures and cools down cleanly', async () => {
		let nowMs = 0;
		const cache = createQueryCache({
			circuitFailureThreshold: 4,
			circuitCooldownMs: 5_000,
			rateLimitPer10s: 20,
			now: () => nowMs
		});
		const fetcher = vi
			.fn<() => Promise<Result<string>>>()
			.mockResolvedValue({ ok: false, error: new AppError('DB_ERROR', 'boom', 500) });

		for (let i = 0; i < 4; i++) {
			const res = await cache.getOrFetch('taxSettings', fetcher);
			expect(res.ok).toBe(false);
			if (!res.ok) expect(res.error.code).toBe('DB_ERROR');
		}
		expect(fetcher).toHaveBeenCalledTimes(4);

		const openRes = await cache.getOrFetch('taxSettings', fetcher);
		expect(openRes.ok).toBe(false);
		if (!openRes.ok) {
			expect(openRes.error.code).toBe('RATE_LIMITED');
			expect(openRes.error.status).toBe(429);
		}
		expect(fetcher).toHaveBeenCalledTimes(4);

		nowMs += 5_000;
		fetcher.mockResolvedValueOnce({ ok: true, data: 'recovered' });
		expect(await cache.getOrFetch('taxSettings', fetcher)).toEqual({ ok: true, data: 'recovered' });
		expect(fetcher).toHaveBeenCalledTimes(5);
	});

	it('does not coalesce or poison cache when an in-flight read is invalidated or forced', async () => {
		const cache = createQueryCache();
		const slow = createDeferred<Result<string>>();
		const freshDeferred = createDeferred<Result<string>>();
		const first = cache.getOrFetch('products', () => slow.promise);
		cache.invalidate(['products']);

		const second = cache.getOrFetch('products', () => freshDeferred.promise);
		expect(second).not.toBe(first);

		freshDeferred.resolve({ ok: true, data: 'fresh' });
		expect(await second).toEqual({ ok: true, data: 'fresh' });

		slow.resolve({ ok: true, data: 'stale' });
		await first;

		const after = vi.fn(async (): Promise<Result<string>> => ({ ok: true, data: 'should-not-run' }));
		expect(await cache.getOrFetch('products', after)).toEqual({ ok: true, data: 'fresh' });
		expect(after).not.toHaveBeenCalled();

		const forcedSlow = createDeferred<Result<string>>();
		const forcedFast = createDeferred<Result<string>>();
		const f1 = cache.getOrFetch('products', () => forcedSlow.promise, { force: true });
		const f2 = cache.getOrFetch('products', () => forcedFast.promise, { force: true });
		expect(f2).not.toBe(f1);
		forcedFast.resolve({ ok: true, data: 'forced-new' });
		expect(await f2).toEqual({ ok: true, data: 'forced-new' });
		forcedSlow.resolve({ ok: true, data: 'forced-old' });
		await f1;
		expect(await cache.getOrFetch('products', after)).toEqual({ ok: true, data: 'forced-new' });
		expect(after).not.toHaveBeenCalled();
	});

	it('allows 50-row sequential bulk import without hitting 429', async () => {
		const cache = createQueryCache();
		const write = vi.fn(async (): Promise<Result<{ ok: true }>> => ({ ok: true, data: { ok: true } }));

		for (let i = 0; i < 50; i++) {
			const c = await cache.runMutation('create_product', write, { rateLimitPer10s: BULK_IMPORT_RATE_LIMIT });
			const a = await cache.runMutation('adjust_stock', write, { rateLimitPer10s: BULK_IMPORT_RATE_LIMIT });
			expect(c.ok).toBe(true);
			expect(a.ok).toBe(true);
		}
		expect(write).toHaveBeenCalledTimes(100);
	});

	it('enforces global concurrent in-flight cap', async () => {
		const cache = createQueryCache({ maxConcurrent: 1 });
		const deferred = createDeferred<Result<string>>();
		const p1 = cache.getOrFetch('products', () => deferred.promise);
		const p2 = await cache.getOrFetch('parties', async () => ({ ok: true, data: 'ok' }));

		expect(p2.ok).toBe(false);
		if (!p2.ok) {
			expect(p2.error.code).toBe('RATE_LIMITED');
			expect(p2.error.status).toBe(429);
		}
		deferred.resolve({ ok: true, data: 'done' });
		await p1;
	});
});

describe('Schema-validated storage & debounced writes (Issue #76)', () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('rejects corrupt or wrong-shape JSON and falls back cleanly', () => {
		const store = stubStorage();
		const isPrefs = (raw: unknown): { count: number } | null =>
			typeof raw === 'object' &&
			raw !== null &&
			'count' in raw &&
			typeof (raw as { count: unknown }).count === 'number'
				? { count: (raw as { count: number }).count }
				: null;

		store.set('k1', '{bad-json');
		expect(loadValidatedState('k1', isPrefs, { count: 0 })).toEqual({ count: 0 });

		store.set('k2', JSON.stringify({ count: 'wrong' }));
		expect(loadValidatedState('k2', isPrefs, { count: 7 })).toEqual({ count: 7 });

		expect(saveValidatedState('k3', { count: 42 })).toBe(true);
		expect(loadValidatedState('k3', isPrefs, { count: 0 })).toEqual({ count: 42 });
	});

	it('handles QuotaExceededError cleanly without throwing', () => {
		stubStorage({
			setItem: () => {
				const err = new Error('Storage quota exceeded');
				err.name = 'QuotaExceededError';
				throw err;
			}
		});
		expect(saveValidatedState('big', { payload: 'x'.repeat(100) })).toBe(false);
	});

	it('debounces rapid page state saves and cancels pending save on clearPageState', () => {
		vi.useFakeTimers();
		const setItem = vi.fn();
		stubStorage({ setItem });

		savePageStateDebounced('agent', { query: 'a' }, 250);
		savePageStateDebounced('agent', { query: 'ab' }, 250);
		expect(setItem).not.toHaveBeenCalled();

		vi.advanceTimersByTime(250);
		expect(setItem).toHaveBeenCalledTimes(1);
		expect(setItem.mock.calls[0]?.[1]).toBe(JSON.stringify({ query: 'ab' }));

		savePageStateDebounced('agent', { query: 'abc' }, 250);
		clearPageState('agent');
		vi.advanceTimersByTime(250);
		expect(setItem).toHaveBeenCalledTimes(1);

		savePageStateDebounced('agent', { query: 'stale' }, 250);
		saveValidatedState('desktop-billing:state:v1:agent', { query: 'immediate' });
		vi.advanceTimersByTime(250);
		expect(setItem).toHaveBeenCalledTimes(2);
		expect(setItem.mock.calls[1]?.[1]).toBe(JSON.stringify({ query: 'immediate' }));
	});
});
