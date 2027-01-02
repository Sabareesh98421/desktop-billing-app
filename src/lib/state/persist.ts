import { trySync } from '$lib/errors';

const PREFIX = 'desktop-billing:state:v1:';
const DEFAULT_DEBOUNCE_MS = 250;
const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cancelPendingWrite(storageKey: string): void {
	const existing = pendingTimers.get(storageKey);
	if (existing !== undefined) {
		clearTimeout(existing);
		pendingTimers.delete(storageKey);
	}
}

export function loadValidatedState<T>(
	key: string,
	validator: (raw: unknown) => T | null,
	fallback: T
): T {
	if (typeof window === 'undefined') return fallback;
	const res = trySync(() => {
		const raw = window.localStorage.getItem(key);
		if (!raw) return fallback;
		const parsed: unknown = JSON.parse(raw);
		const validated = validator(parsed);
		return validated === null ? fallback : validated;
	});
	return res.ok ? res.data : fallback;
}

export function saveValidatedState<T>(key: string, value: T): boolean {
	if (typeof window === 'undefined') return false;
	cancelPendingWrite(key);
	const res = trySync(() => {
		window.localStorage.setItem(key, JSON.stringify(value));
	}, 'Failed to persist local state', 'STORAGE_WRITE_ERROR');
	return res.ok;
}

export function saveValidatedStateDebounced<T>(
	key: string,
	value: T,
	delayMs = DEFAULT_DEBOUNCE_MS
): void {
	if (typeof window === 'undefined') return;
	cancelPendingWrite(key);
	const timer = setTimeout(() => {
		pendingTimers.delete(key);
		saveValidatedState(key, value);
	}, delayMs);
	pendingTimers.set(key, timer);
}

export function loadPageState<T>(pageKey: string, fallback: T): T {
	return loadValidatedState<T>(
		`${PREFIX}${pageKey}`,
		(raw) => {
			if (raw === null || raw === undefined) return null;
			if (isPlainObject(fallback)) {
				return isPlainObject(raw) ? ({ ...fallback, ...raw } as T) : null;
			}
			return raw as T;
		},
		fallback
	);
}

export function savePageState<T>(pageKey: string, value: T): boolean {
	return saveValidatedState(`${PREFIX}${pageKey}`, value);
}

export function savePageStateDebounced<T>(
	pageKey: string,
	value: T,
	delayMs = DEFAULT_DEBOUNCE_MS
): void {
	saveValidatedStateDebounced(`${PREFIX}${pageKey}`, value, delayMs);
}

export function removeValidatedState(key: string): void {
	if (typeof window === 'undefined') return;
	cancelPendingWrite(key);
	trySync(() => {
		window.localStorage.removeItem(key);
	});
}

export function clearPageState(pageKey: string): void {
	removeValidatedState(`${PREFIX}${pageKey}`);
}
