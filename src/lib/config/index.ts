import rawConfig from '../../../config/app.config.json';

export type DbDriver = 'sqlite' | 'postgres';
export type TransportDriver = 'tauri' | 'http';

export interface AppConfig {
	app: {
		name: string;
		mode: 'offline-first' | 'online';
	};
	database: {
		driver: DbDriver;
		sqlitePath: string;
		postgresUrlEnv: string;
		maxConnections: number;
		readOnlyQueryTimeoutMs: number;
		readOnlyMaxRows: number;
	};
	transport: {
		driver: TransportDriver;
		httpBaseUrl: string;
	};
	auth: {
		driver: string;
	};
	storage: {
		driver: string;
		maxImportFileBytes: number;
	};
}

function resolveTransportDriver(envValue: unknown, fallback: TransportDriver): TransportDriver {
	if (envValue === 'tauri' || envValue === 'http') return envValue;
	return fallback;
}

const base = rawConfig as AppConfig;
const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};

export const appConfig: AppConfig = {
	...base,
	transport: {
		driver: resolveTransportDriver(env.PUBLIC_TRANSPORT_DRIVER, base.transport.driver),
		httpBaseUrl: env.PUBLIC_API_BASE_URL || base.transport.httpBaseUrl
	}
};
