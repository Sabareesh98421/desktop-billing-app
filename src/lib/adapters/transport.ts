import { invoke } from '@tauri-apps/api/core';
import { appConfig, type AppConfig } from '../config';
import { AppError, tryAsync, type Result } from '../errors';

export interface TransportClient {
	readonly driver: 'tauri' | 'http';
	call<T>(command: string, payload?: Record<string, unknown>): Promise<Result<T>>;
}

const HTTP_TIMEOUT_MS = 15_000;

class TauriIpcClient implements TransportClient {
	readonly driver = 'tauri' as const;

	async call<T>(command: string, payload?: Record<string, unknown>): Promise<Result<T>> {
		if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) {
			return {
				ok: false,
				error: new AppError(
					'TAURI_UNAVAILABLE',
					'Desktop runtime not detected. Open the Tauri desktop app to save or load local data.',
					503
				)
			};
		}

		return tryAsync<T>(
			() => invoke<T>(command, payload),
			`IPC command "${command}" failed`,
			'IPC_ERROR'
		);
	}
}

class HttpApiClient implements TransportClient {
	readonly driver = 'http' as const;

	constructor(private readonly baseUrl: string) {}

	call<T>(command: string, payload?: Record<string, unknown>): Promise<Result<T>> {
		return tryAsync<T>(
			async () => {
				const url = `${this.baseUrl.replace(/\/$/, '')}/api/${encodeURIComponent(command)}`;
				const res = await fetch(url, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify(payload ?? {}),
					signal: AbortSignal.timeout(HTTP_TIMEOUT_MS)
				});

				if (!res.ok) {
					const body = await res.json().catch(() => null);
					const code =
						typeof body?.code === 'string' && body.code.length > 0 ? body.code : 'HTTP_ERROR';
					const message =
						typeof body?.message === 'string' && body.message.length > 0
							? body.message
							: `HTTP ${res.status} on ${command}`;
					throw new AppError(code, message, res.status, {
						retryable: res.status >= 500
					});
				}

				return (await res.json()) as T;
			},
			`HTTP request "${command}" failed`,
			'HTTP_ERROR'
		);
	}
}

export function createTransport(config: AppConfig = appConfig): TransportClient {
	if (config.transport.driver === 'http') {
		return new HttpApiClient(config.transport.httpBaseUrl);
	}
	return new TauriIpcClient();
}

export const transport: TransportClient = createTransport(appConfig);
