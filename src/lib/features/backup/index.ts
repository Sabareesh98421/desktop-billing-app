import { transport, type TransportClient } from '../../adapters';
import type { Result } from '../../errors';
import { bytesToBase64 } from '../billing';

export {
	appendEmergencyOfflineBill,
	buildFullExcelFallbackWorkbook,
	clearEmergencyOfflineBills,
	loadEmergencyOfflineBills,
	loadOfflineFallbackSnapshot,
	saveOfflineFallbackSnapshot,
	type EmergencyOfflineBill,
	type OfflineFallbackSnapshot
} from './excel-fallback';

export interface SqliteHealthReport {
	status: string;
	integrityOk: boolean;
	integrityDetail: string;
	journalMode: string;
	appVersion: string;
	dbAppVersion: string;
	schemaMigrationCount: number;
	lastUpgradedAt: string | null;
	dbPath: string;
	dbSizeBytes: number;
	productCount: number;
	invoiceCount: number;
	partyCount: number;
	stockMovementCount: number;
	ledgerEntryCount: number;
	backupDir: string;
	backupCount: number;
	lastBackupPath: string | null;
}

export interface BackupResult {
	backupPath: string;
	sizeBytes: number;
	createdAt: string;
	keptBackups: number;
}

export function getSqliteHealthReport(
	client: TransportClient = transport
): Promise<Result<SqliteHealthReport>> {
	return client.call<SqliteHealthReport>('sqlite_health_report');
}

export function createSqliteBackup(
	client: TransportClient = transport
): Promise<Result<BackupResult>> {
	return client.call<BackupResult>('create_sqlite_backup');
}

export function optimizeSqliteDb(
	client: TransportClient = transport
): Promise<Result<string>> {
	return client.call<string>('optimize_sqlite_db');
}

export function writeExcelFallbackFile(
	filename: string,
	xlsxBytes: Uint8Array,
	client: TransportClient = transport
): Promise<Result<string>> {
	return client.call<string>('write_excel_fallback_file', {
		filename,
		xlsxBase64: bytesToBase64(xlsxBytes)
	});
}
