import pkg from '../../../../package.json';
import { tryAsync } from '../../errors';

export const APP_VERSION: string = pkg.version;
export const GITHUB_REPO = 'Sabareesh98421/desktop-billing-app';
export const GITHUB_RELEASES_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
export const GITHUB_RELEASES_PAGE = `https://github.com/${GITHUB_REPO}/releases/latest`;

export type UpdatePhase =
	| 'idle'
	| 'checking'
	| 'up-to-date'
	| 'available'
	| 'downloading'
	| 'ready'
	| 'installing'
	| 'error';

export type UpdateTransport = 'tauri-updater' | 'github-release' | 'none';

export interface UpdateState {
	currentVersion: string;
	latestVersion: string | null;
	releaseNotes: string;
	releaseUrl: string;
	phase: UpdatePhase;
	transport: UpdateTransport;
	mandatory: boolean;
	progressPercent: number | null;
	downloadedBytes: number;
	totalBytes: number | null;
	checkedAt: string | null;
	error: string;
}

export interface NativeUpdateHandle {
	version: string;
	body?: string | null;
	download: (
		onEvent?: (event: {
			event: 'Started' | 'Progress' | 'Finished';
			data?: { contentLength?: number; chunkLength?: number };
		}) => void
	) => Promise<void>;
	install: () => Promise<void>;
}

export function initialUpdateState(currentVersion = APP_VERSION): UpdateState {
	return {
		currentVersion,
		latestVersion: null,
		releaseNotes: '',
		releaseUrl: GITHUB_RELEASES_PAGE,
		phase: 'idle',
		transport: 'none',
		mandatory: true,
		progressPercent: null,
		downloadedBytes: 0,
		totalBytes: null,
		checkedAt: null,
		error: ''
	};
}

/** Normalize a version tag like "v0.3.0" or "0.3.0-beta.1" into numeric [major, minor, patch]. */
export function parseSemver(raw: string): [number, number, number] | null {
	const cleaned = raw.trim().replace(/^v/i, '').split('-')[0].split('+')[0];
	const parts = cleaned.split('.');
	if (parts.length < 2 || parts.length > 3) return null;
	const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : Number.NaN));
	if (nums.some((n) => !Number.isSafeInteger(n))) return null;
	return [nums[0], nums[1], nums[2] ?? 0];
}

/** Returns > 0 if `a > b`, < 0 if `a < b`, 0 if equal or unparseable. */
export function compareSemver(a: string, b: string): number {
	const pa = parseSemver(a);
	const pb = parseSemver(b);
	if (!pa || !pb) return 0;
	for (let i = 0; i < 3; i++) {
		if (pa[i] !== pb[i]) return pa[i] - pb[i];
	}
	return 0;
}

export function isUpdateRequired(currentVersion: string, latestVersion: string): boolean {
	return compareSemver(latestVersion, currentVersion) > 0;
}

export function computeDownloadPercent(downloaded: number, total: number | null): number | null {
	if (!total || total <= 0) return null;
	return Math.max(0, Math.min(100, Math.round((downloaded / total) * 100)));
}

export function summarizeReleaseNotes(notes: string, maxChars = 240): string {
	const clean = notes
		.replace(/^#+\s*/gm, '')
		.replace(/\r\n?/g, '\n')
		.split('\n')
		.map((l) => l.trim())
		.filter(Boolean)
		.join(' · ');
	if (clean.length <= maxChars) return clean;
	return `${clean.slice(0, maxChars - 1)}…`;
}

export function isTauriRuntime(): boolean {
	return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export interface GitHubReleaseInfo {
	version: string;
	notes: string;
	htmlUrl: string;
}

/** Fallback read-only check against GitHub Releases latest API (safe offline failure). */
export async function checkGitHubLatestRelease(
	fetchImpl: typeof fetch = fetch,
	apiUrl = GITHUB_RELEASES_API
): Promise<GitHubReleaseInfo | null> {
	const res = await tryAsync(async () => {
		const response = await fetchImpl(apiUrl, {
			headers: { Accept: 'application/vnd.github+json' }
		});
		if (!response.ok) return null;
		const json = (await response.json()) as {
			tag_name?: string;
			body?: string;
			html_url?: string;
			draft?: boolean;
		};
		if (!json?.tag_name || json.draft) return null;
		const version = json.tag_name.replace(/^v/i, '').trim();
		if (!parseSemver(version)) return null;
		return {
			version,
			notes: typeof json.body === 'string' ? json.body : '',
			htmlUrl: typeof json.html_url === 'string' ? json.html_url : GITHUB_RELEASES_PAGE
		};
	});
	return res.ok ? res.data : null;
}

/**
 * Check for updates silently in the background.
 * 1. In Tauri desktop with signed updater configured, uses `@tauri-apps/plugin-updater`.
 * 2. Falls back to GitHub Releases metadata so mandatory update notices work even in unsigned/dev builds.
 */
export async function checkForMandatoryUpdate(
	currentVersion = APP_VERSION
): Promise<{
	state: UpdateState;
	nativeHandle: NativeUpdateHandle | null;
}> {
	const checkedAt = new Date().toISOString();

	if (isTauriRuntime()) {
		const nativeRes = await tryAsync(async () => {
			const updaterMod = await import('@tauri-apps/plugin-updater');
			return updaterMod.check();
		});
		if (nativeRes.ok) {
			const update = nativeRes.data;
			if (update && isUpdateRequired(currentVersion, update.version)) {
				return {
					state: {
						...initialUpdateState(currentVersion),
						latestVersion: update.version,
						releaseNotes: update.body ?? '',
						releaseUrl: GITHUB_RELEASES_PAGE,
						phase: 'available',
						transport: 'tauri-updater',
						mandatory: true,
						checkedAt
					},
					nativeHandle: update as unknown as NativeUpdateHandle
				};
			}
			return {
				state: {
					...initialUpdateState(currentVersion),
					latestVersion: currentVersion,
					phase: 'up-to-date',
					transport: 'tauri-updater',
					checkedAt
				},
				nativeHandle: null
			};
		}
	}

	const gh = await checkGitHubLatestRelease();
	if (!gh) {
		return {
			state: {
				...initialUpdateState(currentVersion),
				phase: 'idle',
				transport: 'none',
				checkedAt
			},
			nativeHandle: null
		};
	}

	if (isUpdateRequired(currentVersion, gh.version)) {
		return {
			state: {
				...initialUpdateState(currentVersion),
				latestVersion: gh.version,
				releaseNotes: gh.notes,
				releaseUrl: gh.htmlUrl,
				phase: 'available',
				transport: 'github-release',
				mandatory: true,
				checkedAt
			},
			nativeHandle: null
		};
	}

	return {
		state: {
			...initialUpdateState(currentVersion),
			latestVersion: gh.version,
			phase: 'up-to-date',
			transport: 'github-release',
			checkedAt
		},
		nativeHandle: null
	};
}

/**
 * Download a native Tauri update silently in the background while the user keeps working.
 * Reports progress without blocking UI or discarding active drafts.
 */
export async function downloadNativeUpdateInBackground(
	handle: NativeUpdateHandle,
	onProgress: (downloadedBytes: number, totalBytes: number | null, percent: number | null) => void
): Promise<{ ok: true } | { ok: false; error: string }> {
	let downloaded = 0;
	let total: number | null = null;
	const res = await tryAsync(() =>
		handle.download((event) => {
			if (event.event === 'Started') {
				total = event.data?.contentLength ?? null;
				onProgress(0, total, computeDownloadPercent(0, total));
			} else if (event.event === 'Progress') {
				downloaded += event.data?.chunkLength ?? 0;
				onProgress(downloaded, total, computeDownloadPercent(downloaded, total));
			} else if (event.event === 'Finished') {
				onProgress(total ?? downloaded, total, 100);
			}
		})
	);
	if (!res.ok) return { ok: false, error: res.error.message };
	return { ok: true };
}

/** Install a downloaded native Tauri update and relaunch cleanly. */
export async function applyNativeUpdateAndRelaunch(
	handle: NativeUpdateHandle
): Promise<{ ok: true } | { ok: false; error: string }> {
	const installRes = await tryAsync(() => handle.install());
	if (!installRes.ok) return { ok: false, error: installRes.error.message };
	const relaunchRes = await tryAsync(async () => {
		const procMod = await import('@tauri-apps/plugin-process');
		await procMod.relaunch();
	});
	if (!relaunchRes.ok) return { ok: false, error: relaunchRes.error.message };
	return { ok: true };
}
