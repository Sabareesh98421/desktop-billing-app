import { describe, expect, it, vi } from 'vitest';
import { loadPageState, savePageState, clearPageState } from '$lib/state/persist';

describe('Universal Page State Persistence', () => {
	it('returns fallback safely when window/localStorage is unavailable (SSR/Node)', () => {
		const fallback = { query: '', page: 0 };
		expect(loadPageState('inventory', fallback)).toEqual(fallback);
		expect(() => savePageState('inventory', { query: 'pipe', page: 2 })).not.toThrow();
		expect(() => clearPageState('inventory')).not.toThrow();
	});

	it('merges persisted partial objects with fallback defaults in browser env', () => {
		const store = new Map<string, string>();
		const mockWin = {
			localStorage: {
				getItem: (k: string) => store.get(k) ?? null,
				setItem: (k: string, v: string) => store.set(k, v),
				removeItem: (k: string) => store.delete(k)
			}
		};
		vi.stubGlobal('window', mockWin);
		try {
			savePageState('agent', { query: 'sales' });
			expect(loadPageState('agent', { query: '', history: [] })).toEqual({
				query: 'sales',
				history: []
			});
			clearPageState('agent');
			expect(loadPageState('agent', { query: '', history: [] })).toEqual({
				query: '',
				history: []
			});
		} finally {
			vi.unstubAllGlobals();
		}
	});
});
