import { trySync } from '$lib/errors';

const PREFIX = 'desktop-billing:state:v1:';

export function loadPageState<T>(pageKey: string, fallback: T): T {
	if (typeof window === 'undefined') return fallback;
	const res = trySync(() => {
		const raw = window.localStorage.getItem(`${PREFIX}${pageKey}`);
		if (!raw) return fallback;
		const parsed = JSON.parse(raw);
		if (parsed === null || parsed === undefined) return fallback;
		if (
			typeof fallback === 'object' &&
			fallback !== null &&
			!Array.isArray(fallback) &&
			typeof parsed === 'object' &&
			!Array.isArray(parsed)
		) {
			return { ...fallback, ...parsed } as T;
		}
		return parsed as T;
	});
	return res.ok ? res.data : fallback;
}

export function savePageState<T>(pageKey: string, value: T): void {
	if (typeof window === 'undefined') return;
	trySync(() => {
		window.localStorage.setItem(`${PREFIX}${pageKey}`, JSON.stringify(value));
	});
}

export function clearPageState(pageKey: string): void {
	if (typeof window === 'undefined') return;
	trySync(() => {
		window.localStorage.removeItem(`${PREFIX}${pageKey}`);
	});
}
