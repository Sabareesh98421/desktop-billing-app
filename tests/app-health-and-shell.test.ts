import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError, type Result } from '../src/lib/errors';
import type { HealthStatus } from '../src/lib/domain';

const { mockCall } = vi.hoisted(() => ({
	mockCall: vi.fn<() => Promise<Result<HealthStatus>>>()
}));

vi.mock('../src/lib/adapters/transport', () => ({
	transport: {
		driver: 'tauri',
		call: mockCall
	}
}));

import { resolveRouteMeta } from '../src/lib/components/navigation';
import {
	checkBackendHealth,
	healthStore,
	reportTransportFailure,
	resolveHealthStatus
} from '../src/lib/state/health.svelte';

const OK_HEALTH: Result<HealthStatus> = {
	ok: true,
	data: {
		status: 'ok',
		dbDriver: 'sqlite',
		schemaReady: true
	}
};

describe('Backend health status resolution (Issue #76)', () => {
	beforeEach(() => {
		mockCall.mockReset();
	});

	it('resolves all four health states cleanly', () => {
		expect(resolveHealthStatus(OK_HEALTH, false)).toBe('connected');
		expect(resolveHealthStatus(OK_HEALTH, true)).toBe('safe-mode');
		expect(
			resolveHealthStatus(
				{ ok: false, error: new AppError('TAURI_UNAVAILABLE', 'No desktop runtime', 503) },
				false
			)
		).toBe('offline');
		expect(
			resolveHealthStatus(
				{ ok: false, error: new AppError('DB_ERROR', 'SQLite ping failed', 500) },
				false
			)
		).toBe('degraded');
		expect(
			resolveHealthStatus(
				{ ok: false, error: new AppError('DB_ERROR', 'SQLite ping failed', 500) },
				true
			)
		).toBe('degraded');
	});

	it('transitions healthStore through checkBackendHealth and clears errorMessage on recovery', async () => {
		expect(typeof healthStore.version).toBe('string');
		expect(healthStore.version.length).toBeGreaterThan(0);

		mockCall.mockResolvedValueOnce(OK_HEALTH);
		const connected = await healthStore.checkBackendHealth();
		expect(connected).toBe('connected');
		expect(healthStore.status).toBe('connected');
		expect(healthStore.errorMessage).toBe('');
		expect(healthStore.lastCheckedAt).not.toBeNull();
		expect(mockCall).toHaveBeenCalledWith('health_check');

		mockCall.mockResolvedValueOnce(OK_HEALTH);
		expect(await checkBackendHealth({ safeMode: true })).toBe('safe-mode');
		expect(healthStore.status).toBe('safe-mode');

		mockCall.mockResolvedValueOnce({
			ok: false,
			error: new AppError('TAURI_UNAVAILABLE', 'Desktop runtime missing', 503)
		});
		expect(await healthStore.checkBackendHealth()).toBe('offline');
		expect(healthStore.status).toBe('offline');
		expect(healthStore.errorMessage).toBe('Desktop runtime missing');

		mockCall.mockResolvedValueOnce({
			ok: false,
			error: new AppError('DB_ERROR', 'Database locked', 500)
		});
		expect(await healthStore.checkBackendHealth()).toBe('degraded');
		expect(healthStore.status).toBe('degraded');
		expect(healthStore.errorMessage).toBe('Database locked');

		mockCall.mockResolvedValueOnce(OK_HEALTH);
		expect(await healthStore.checkBackendHealth()).toBe('connected');
		expect(healthStore.status).toBe('connected');
		expect(healthStore.errorMessage).toBe('');
	});

	it('immediately reflects domain transport failures without polling', () => {
		reportTransportFailure(new AppError('TAURI_UNAVAILABLE', 'Runtime unavailable', 503));
		expect(healthStore.status).toBe('offline');
		expect(healthStore.errorMessage).toBe('Runtime unavailable');
		expect(healthStore.lastCheckedAt).not.toBeNull();

		healthStore.reportTransportFailure(new AppError('IPC_ERROR', 'Query failed', 500));
		expect(healthStore.status).toBe('degraded');
		expect(healthStore.errorMessage).toBe('Query failed');
	});

	it('does not flip connected health degraded on auth, rate-limit, or validation errors', async () => {
		mockCall.mockResolvedValueOnce(OK_HEALTH);
		expect(await healthStore.checkBackendHealth()).toBe('connected');

		for (const err of [
			new AppError('UNAUTHORIZED', 'Sign in required', 401),
			new AppError('RATE_LIMITED', 'Too many requests', 429),
			new AppError('VALIDATION_ERROR', 'Invalid input', 400)
		]) {
			reportTransportFailure(err);
			expect(healthStore.status).toBe('connected');
			expect(healthStore.errorMessage).toBe('');
		}
	});
});

describe('Route metadata lookup (Issue #76)', () => {
	it('keeps sidebar state consistent (hideSidebar: false) across all routes including /billing', () => {
		const sidebarRoutes: Array<[string, string]> = [
			['/', 'Inventory'],
			['/dashboard', 'Dashboard'],
			['/billing', 'Billing Counter'],
			['/inventory/import', 'Import Inventory'],
			['/creditors', 'Creditors'],
			['/debtors', 'Debtors'],
			['/parties', 'Parties & Accounts'],
			['/reports', 'Reports'],
			['/agent', 'Agent'],
			['/settings', 'Settings']
		];

		for (const [path, expectedTitle] of sidebarRoutes) {
			const meta = resolveRouteMeta(path);
			expect(meta.title, `title for ${path}`).toBe(expectedTitle);
			expect(meta.hideSidebar, `hideSidebar for ${path}`).toBe(false);
		}

		expect(resolveRouteMeta('/billing?draft=1#top')).toMatchObject({
			title: 'Billing Counter',
			hideSidebar: false
		});
		expect(resolveRouteMeta('/settings/#tax')).toMatchObject({
			title: 'Settings',
			hideSidebar: false
		});
	});
});
