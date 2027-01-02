import { transport } from '../adapters/transport';
import type { HealthStatus } from '../domain';
import type { AppError, Result } from '../errors';
import { APP_VERSION } from '../features/updater/updater';

export type BackendHealthStatus = 'checking' | 'connected' | 'offline' | 'degraded' | 'safe-mode';

const HEALTH_CHECK_COMMAND = 'health_check';
const TAURI_UNAVAILABLE_CODE = 'TAURI_UNAVAILABLE';
const INFRA_ERROR_CODES = new Set([
	TAURI_UNAVAILABLE_CODE,
	'DATABASE_ERROR',
	'CONFIG_ERROR',
	'IPC_ERROR'
]);

let status = $state<BackendHealthStatus>('checking');
let lastCheckedAt = $state<string | null>(null);
let errorMessage = $state('');

export function resolveHealthStatus(
	result: Result<HealthStatus>,
	safeMode = false
): BackendHealthStatus {
	if (!result.ok) {
		return result.error.code === TAURI_UNAVAILABLE_CODE ? 'offline' : 'degraded';
	}
	return safeMode ? 'safe-mode' : 'connected';
}

export function reportTransportFailure(error: AppError): void {
	if (!INFRA_ERROR_CODES.has(error.code) && error.status < 500) return;
	status = resolveHealthStatus({ ok: false, error });
	errorMessage = error.message;
	lastCheckedAt = new Date().toISOString();
}

export async function checkBackendHealth(opts?: {
	safeMode?: boolean;
}): Promise<BackendHealthStatus> {
	status = 'checking';
	const res = await transport.call<HealthStatus>(HEALTH_CHECK_COMMAND);
	const next = resolveHealthStatus(res, Boolean(opts?.safeMode));
	status = next;
	errorMessage = res.ok ? '' : res.error.message;
	lastCheckedAt = new Date().toISOString();
	return next;
}

export const healthStore = {
	get status(): BackendHealthStatus {
		return status;
	},
	get lastCheckedAt(): string | null {
		return lastCheckedAt;
	},
	get errorMessage(): string {
		return errorMessage;
	},
	get version(): string {
		return APP_VERSION;
	},
	checkBackendHealth,
	reportTransportFailure
};
