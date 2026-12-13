import { describe, expect, it } from 'vitest';
import { appConfig } from '../src/lib/config';
import { AppError, isAppError, toAppError, tryAsync, trySync } from '../src/lib/errors';
import { createTransport } from '../src/lib/adapters';

describe('Project scaffold & config boundaries', () => {
	it('loads default app config with sqlite and tauri drivers', () => {
		expect(appConfig.database.driver).toBe('sqlite');
		expect(appConfig.transport.driver).toBe('tauri');
		expect(appConfig.database.readOnlyMaxRows).toBeGreaterThan(0);
	});

	it('wraps synchronous errors into you-little-brat AppError', () => {
		const res = trySync(() => {
			throw new Error('boom');
		}, 'fallback');

		expect(res.ok).toBe(false);
		if (!res.ok) {
			expect(isAppError(res.error)).toBe(true);
			expect(res.error.message).toBe('boom');
		}
	});

	it('preserves existing AppError instances in tryAsync', async () => {
		const original = new AppError('INVALID_SKU', 'Invalid SKU', 400);
		const res = await tryAsync(async () => {
			throw original;
		});

		expect(res.ok).toBe(false);
		if (!res.ok) {
			expect(res.error).toBe(original);
			expect(res.error.code).toBe('INVALID_SKU');
		}
	});

	it('normalizes structured Rust/Tauri error payloads', () => {
		const err = toAppError({ code: 'VALIDATION_ERROR', message: 'Quantity must be positive' });
		expect(isAppError(err)).toBe(true);
		expect(err.code).toBe('VALIDATION_ERROR');
		expect(err.message).toBe('Quantity must be positive');
	});

	it('selects transport client from config', () => {
		const tauriClient = createTransport(appConfig);
		expect(tauriClient.driver).toBe('tauri');

		const httpClient = createTransport({
			...appConfig,
			transport: { driver: 'http', httpBaseUrl: 'http://127.0.0.1:8787' }
		});
		expect(httpClient.driver).toBe('http');
	});

	it('returns clean TAURI_UNAVAILABLE error outside Tauri desktop runtime', async () => {
		const tauriClient = createTransport(appConfig);
		const res = await tauriClient.call('list_products');
		expect(res.ok).toBe(false);
		if (!res.ok) {
			expect(res.error.code).toBe('TAURI_UNAVAILABLE');
			expect(res.error.message).not.toContain('Cannot read properties');
		}
	});
});
