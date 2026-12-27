import type { Product } from '../../domain';
import { trySync } from '../../errors';

export type CheatSheetShortcutKey = 'F3' | 'F6' | 'F7' | 'F8' | 'Alt+Q' | 'Alt+K';

export const CHEAT_SHEET_SHORTCUT_OPTIONS: { value: CheatSheetShortcutKey; label: string }[] = [
	{ value: 'F3', label: 'F3 (Recommended · next to F2 Search)' },
	{ value: 'F6', label: 'F6' },
	{ value: 'F7', label: 'F7' },
	{ value: 'F8', label: 'F8' },
	{ value: 'Alt+Q', label: 'Alt + Q (Quick Sheet)' },
	{ value: 'Alt+K', label: 'Alt + K' }
];

export interface ProductCheatEntry {
	productId: string;
	code: string;
	quickQty: number;
	pinned: boolean;
	updatedAt: string;
}

export interface CheatSheetConfig {
	shortcutKey: CheatSheetShortcutKey;
	showBarInBilling: boolean;
	entries: Record<string, ProductCheatEntry>;
}

export type CheatSheetMutationResult =
	| { ok: true; config: CheatSheetConfig }
	| { ok: false; error: string };

const STORAGE_KEY = 'desktop-billing.cheat-sheet.v1';
const VALID_CODE_RE = /^[A-Z0-9-]{1,12}$/;
const VALID_SHORTCUTS = new Set<CheatSheetShortcutKey>(
	CHEAT_SHEET_SHORTCUT_OPTIONS.map((o) => o.value)
);

export function defaultCheatSheetConfig(): CheatSheetConfig {
	return {
		shortcutKey: 'F3',
		showBarInBilling: true,
		entries: {}
	};
}

export function normalizeCheatCode(raw: string): string {
	return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function isValidCheatCode(code: string): boolean {
	return VALID_CODE_RE.test(code);
}

export function loadCheatSheetConfig(): CheatSheetConfig {
	if (typeof window === 'undefined') return defaultCheatSheetConfig();
	const res = trySync(() => {
		const raw = window.localStorage.getItem(STORAGE_KEY);
		if (!raw) return defaultCheatSheetConfig();
		const parsed = JSON.parse(raw) as Partial<CheatSheetConfig>;
		const defaults = defaultCheatSheetConfig();
		const shortcutKey =
			parsed.shortcutKey && VALID_SHORTCUTS.has(parsed.shortcutKey)
				? parsed.shortcutKey
				: defaults.shortcutKey;
		const showBarInBilling =
			typeof parsed.showBarInBilling === 'boolean'
				? parsed.showBarInBilling
				: defaults.showBarInBilling;
		const cleanEntries: Record<string, ProductCheatEntry> = {};
		const seenCodes = new Set<string>();
		if (parsed.entries && typeof parsed.entries === 'object') {
			for (const [productId, entry] of Object.entries(parsed.entries)) {
				if (!entry || typeof entry !== 'object') continue;
				const code = normalizeCheatCode(String(entry.code ?? ''));
				if (!isValidCheatCode(code) || seenCodes.has(code)) continue;
				seenCodes.add(code);
				const qty = Number(entry.quickQty);
				cleanEntries[productId] = {
					productId,
					code,
					quickQty: Number.isSafeInteger(qty) && qty >= 1 && qty <= 10_000 ? qty : 1,
					pinned: Boolean(entry.pinned),
					updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : ''
				};
			}
		}
		return { shortcutKey, showBarInBilling, entries: cleanEntries };
	});
	return res.ok ? res.data : defaultCheatSheetConfig();
}

export function saveCheatSheetConfig(config: CheatSheetConfig): void {
	if (typeof window === 'undefined') return;
	trySync(() => {
		window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
		window.dispatchEvent(new Event('desktop-billing:cheat-sheet-changed'));
	});
}

/**
 * Sets or removes a product's unique cheat-sheet code. Guarantees no two products
 * can ever share the same code (case-insensitive) even across thousands of SKUs.
 */
export function setProductCheatEntry(
	config: CheatSheetConfig,
	products: Product[],
	productId: string,
	rawCode: string,
	quickQty = 1,
	pinned = false
): CheatSheetMutationResult {
	const code = normalizeCheatCode(rawCode);
	const nextEntries = { ...config.entries };

	if (!code) {
		delete nextEntries[productId];
		return { ok: true, config: { ...config, entries: nextEntries } };
	}

	if (!isValidCheatCode(code)) {
		return {
			ok: false,
			error: 'Cheat code must be 1–12 letters, numbers, or hyphens (e.g., 1, 15, W1, P-25).'
		};
	}

	const parsedQty = Math.trunc(Number(quickQty));
	const safeQty = Number.isSafeInteger(parsedQty) && parsedQty >= 1 && parsedQty <= 10_000 ? parsedQty : 1;

	for (const [otherId, entry] of Object.entries(config.entries)) {
		if (otherId !== productId && entry.code === code) {
			const owner = products.find((p) => p.id === otherId);
			const ownerLabel = owner ? `${owner.name} (${owner.sku})` : 'another product';
			return {
				ok: false,
				error: `Code "${code}" is already assigned to ${ownerLabel}. Each product must have a unique cheat code.`
			};
		}
	}

	nextEntries[productId] = {
		productId,
		code,
		quickQty: safeQty,
		pinned: Boolean(pinned),
		updatedAt: new Date().toISOString()
	};
	return { ok: true, config: { ...config, entries: nextEntries } };
}

/**
 * Assigns fast sequential unique codes ("1", "2", "3", ...) to any product that does
 * not yet have a cheat-sheet code while preserving all existing custom assignments.
 */
export function autoAssignUniqueCheatCodes(
	config: CheatSheetConfig,
	products: Product[]
): { config: CheatSheetConfig; assignedCount: number } {
	const nextEntries: Record<string, ProductCheatEntry> = { ...config.entries };
	const usedCodes = new Set<string>(Object.values(nextEntries).map((e) => e.code));
	let nextNum = 1;
	let assignedCount = 0;
	const now = new Date().toISOString();

	for (const product of products) {
		if (nextEntries[product.id]) continue;
		while (usedCodes.has(String(nextNum))) nextNum++;
		const code = String(nextNum);
		usedCodes.add(code);
		nextEntries[product.id] = {
			productId: product.id,
			code,
			quickQty: 1,
			pinned: false,
			updatedAt: now
		};
		assignedCount++;
		nextNum++;
	}

	return {
		config: { ...config, entries: nextEntries },
		assignedCount
	};
}

export function matchesCheatSheetShortcut(
	event: KeyboardEvent,
	shortcutKey: CheatSheetShortcutKey
): boolean {
	if (shortcutKey.startsWith('Alt+')) {
		const expected = shortcutKey.slice(4).toLowerCase();
		return (
			event.altKey &&
			!event.ctrlKey &&
			!event.metaKey &&
			!event.shiftKey &&
			event.key.toLowerCase() === expected
		);
	}
	return (
		!event.ctrlKey &&
		!event.metaKey &&
		!event.altKey &&
		!event.shiftKey &&
		event.key === shortcutKey
	);
}

export interface ProductWithCheatMeta {
	product: Product;
	entry: ProductCheatEntry | null;
}

function compareCodesNaturally(a: string, b: string): number {
	const aNum = /^\d+$/.test(a) ? Number(a) : null;
	const bNum = /^\d+$/.test(b) ? Number(b) : null;
	if (aNum !== null && bNum !== null) return aNum - bNum;
	if (aNum !== null) return -1;
	if (bNum !== null) return 1;
	return a.localeCompare(b);
}

/**
 * Ranks products for fast Billing counter entry:
 * 1) Exact cheat code match
 * 2) Cheat code prefix match
 * 3) Exact SKU match
 * 4) Pinned cheat-sheet products
 * 5) Mapped cheat-sheet products (natural code order)
 * 6) Remaining SKU / name matches
 */
export function searchProductsWithCheatSheet(
	products: Product[],
	rawQuery: string,
	config: CheatSheetConfig
): ProductWithCheatMeta[] {
	const qLower = rawQuery.trim().toLowerCase();
	const qCode = normalizeCheatCode(rawQuery);
	const matched: ProductWithCheatMeta[] = [];

	for (const product of products) {
		const entry = config.entries[product.id] ?? null;
		if (!qLower) {
			matched.push({ product, entry });
			continue;
		}
		const codeMatch = entry ? entry.code.toLowerCase().includes(qLower) : false;
		const skuMatch = product.sku.toLowerCase().includes(qLower);
		const nameMatch = product.name.toLowerCase().includes(qLower);
		if (codeMatch || skuMatch || nameMatch) {
			matched.push({ product, entry });
		}
	}

	matched.sort((a, b) => {
		if (qCode) {
			const aExactCode = a.entry?.code === qCode ? 0 : 1;
			const bExactCode = b.entry?.code === qCode ? 0 : 1;
			if (aExactCode !== bExactCode) return aExactCode - bExactCode;

			const aPrefixCode = a.entry?.code.startsWith(qCode) ? 0 : 1;
			const bPrefixCode = b.entry?.code.startsWith(qCode) ? 0 : 1;
			if (aPrefixCode !== bPrefixCode) return aPrefixCode - bPrefixCode;

			const aExactSku = a.product.sku.toUpperCase() === qCode ? 0 : 1;
			const bExactSku = b.product.sku.toUpperCase() === qCode ? 0 : 1;
			if (aExactSku !== bExactSku) return aExactSku - bExactSku;
		}

		const aPin = a.entry?.pinned ? 0 : 1;
		const bPin = b.entry?.pinned ? 0 : 1;
		if (aPin !== bPin) return aPin - bPin;

		if (a.entry && b.entry) return compareCodesNaturally(a.entry.code, b.entry.code);
		if (a.entry && !b.entry) return -1;
		if (!a.entry && b.entry) return 1;
		return a.product.name.localeCompare(b.product.name);
	});

	return matched;
}
