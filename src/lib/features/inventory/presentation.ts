import type { NewProduct, Product, StockAdjustment } from '../../domain';

export type StockStatus = 'OK' | 'Low' | 'Out';

export interface ProductDraft {
	sku: string;
	name: string;
	unit: string;
	costPrice?: string;
	unitPrice: string;
	taxRate: string;
	reorderLevel: string;
}

export interface StockAdjustmentDraft {
	direction: 'in' | 'out';
	quantity: string;
	reason: string;
}

export type ProductField = keyof ProductDraft;
export type StockAdjustmentField = 'quantity' | 'reason';
export type FormErrors<Field extends string> = Partial<Record<Field, string>>;
export type ParseResult<Value, Field extends string> =
	| { ok: true; value: Value }
	| { ok: false; errors: FormErrors<Field> };

const MAX_SKU_CHARS = 64;
const MAX_NAME_CHARS = 200;
const MAX_UNIT_CHARS = 32;
const MAX_REASON_CHARS = 500;
const MAX_TAX_RATE_BPS = 10_000;

export interface ProductUnitOption {
	value: string;
	label: string;
}

export interface ProductUnitGroup {
	label: string;
	units: ProductUnitOption[];
}

/** Curated Electrical & Plumbing discipline unit catalog (prevents numeric/arbitrary units like "20", "30"). */
export const PRODUCT_UNIT_GROUPS: ProductUnitGroup[] = [
	{
		label: 'Count & Packaging',
		units: [
			{ value: 'pcs', label: 'PCS (Pieces)' },
			{ value: 'nos', label: 'NOS (Numbers)' },
			{ value: 'box', label: 'BOX (Box)' },
			{ value: 'pack', label: 'PACK (Pack)' },
			{ value: 'set', label: 'SET (Set)' },
			{ value: 'pair', label: 'PAIR (Pair)' },
			{ value: 'bundle', label: 'BUNDLE (Bundle)' },
			{ value: 'carton', label: 'CARTON (Carton)' },
			{ value: 'bag', label: 'BAG (Bag)' },
			{ value: 'doz', label: 'DOZ (Dozen)' },
			{ value: 'each', label: 'EACH (Each)' },
			{ value: 'reams', label: 'REAMS (Reams)' }
		]
	},
	{
		label: 'Electrical — Wire, Cable & Conduit',
		units: [
			{ value: 'm', label: 'm (Meter)' },
			{ value: 'ft', label: 'ft (Feet)' },
			{ value: 'mm', label: 'mm (Millimeter)' },
			{ value: 'cm', label: 'cm (Centimeter)' },
			{ value: 'coil', label: 'COIL (Wire Coil)' },
			{ value: 'roll', label: 'ROLL (Cable / Tape Roll)' },
			{ value: 'sqmm', label: 'sqmm (Cable Cross-Section)' },
			{ value: 'sqft', label: 'sqft (Area / Conduit)' }
		]
	},
	{
		label: 'Plumbing — Pipes, Fittings & Solvents',
		units: [
			{ value: 'in', label: 'in (Pipe Diameter Inch)' },
			{ value: 'length', label: 'LENGTH (Standard Pipe Length)' },
			{ value: 'ltr', label: 'ltr (Liter)' },
			{ value: 'ml', label: 'ml (Milliliter)' },
			{ value: 'kg', label: 'kg (Kilogram)' },
			{ value: 'gm', label: 'gm (Gram)' },
			{ value: 'tin', label: 'TIN (Solvent / Adhesive Tin)' },
			{ value: 'btl', label: 'BTL (Bottle)' }
		]
	}
];

export const QUICK_UNIT_PICKS = ['pcs', 'box', 'mm', 'cm', 'm', 'ft', 'coil', 'roll', 'ltr', 'kg'] as const;

const UNIT_ALIASES: Record<string, string> = {
	pc: 'pcs',
	piece: 'pcs',
	pieces: 'pcs',
	no: 'nos',
	number: 'nos',
	numbers: 'nos',
	boxes: 'box',
	packs: 'pack',
	pkt: 'pack',
	pkts: 'pack',
	mtr: 'm',
	meter: 'm',
	meters: 'm',
	metre: 'm',
	metres: 'm',
	feet: 'ft',
	foot: 'ft',
	inch: 'in',
	inches: 'in',
	kgs: 'kg',
	gms: 'gm',
	gram: 'gm',
	grams: 'gm',
	l: 'ltr',
	liter: 'ltr',
	liters: 'ltr',
	litre: 'ltr',
	litres: 'ltr',
	ltrs: 'ltr',
	ream: 'reams',
	ctn: 'carton',
	unit: 'pcs',
	units: 'pcs'
};

export const ALLOWED_PRODUCT_UNITS = new Set(
	PRODUCT_UNIT_GROUPS.flatMap((group) => group.units.map((u) => u.value))
);

export function normalizeProductUnit(raw: string): string {
	const cleaned = raw.trim().toLowerCase();
	return UNIT_ALIASES[cleaned] ?? cleaned;
}

export function isValidProductUnit(raw: string): boolean {
	const normalized = normalizeProductUnit(raw);
	if (!normalized || /\d/.test(normalized)) return false;
	return ALLOWED_PRODUCT_UNITS.has(normalized);
}

export function formatMinorUnits(minorUnits: number): string {
	const sign = minorUnits < 0 ? '-' : '';
	const absolute = Math.abs(minorUnits);
	const whole = Math.floor(absolute / 100);
	const fraction = String(absolute % 100).padStart(2, '0');
	const groupedWhole = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
	return `${sign}${groupedWhole}.${fraction}`;
}

export function formatTaxRate(taxRateBps: number): string {
	const whole = Math.floor(taxRateBps / 100);
	const fraction = String(taxRateBps % 100).padStart(2, '0').replace(/0+$/, '');
	return `${whole}${fraction ? `.${fraction}` : ''}%`;
}

export function formatPriceMargin(costPriceMinor: number, sellPriceMinor: number): string | null {
	if (costPriceMinor <= 0 || sellPriceMinor <= 0) return null;
	const diff = sellPriceMinor - costPriceMinor;
	const sign = diff >= 0 ? '+' : '-';
	const absDiff = Math.abs(diff);
	const pctBps = Number(
		(BigInt(absDiff) * 10_000n + BigInt(costPriceMinor) / 2n) / BigInt(costPriceMinor)
	);
	return `Margin: ${diff < 0 ? '-' : ''}₹${formatMinorUnits(absDiff)} (${sign}${formatTaxRate(pctBps)})`;
}

export function parseDecimalToMinor(value: string): number | null {
	return parseDecimalToScaledInteger(value);
}

export function getStockStatus(product: Product): StockStatus {
	if (product.stockOnHand <= 0) return 'Out';
	if (product.stockOnHand <= product.reorderLevel) return 'Low';
	return 'OK';
}

export function filterProducts(
	products: Product[],
	query: string,
	attentionOnly: boolean
): Product[] {
	const normalizedQuery = query.trim().toLocaleLowerCase();
	return products.filter((product) => {
		if (attentionOnly && getStockStatus(product) === 'OK') return false;
		if (!normalizedQuery) return true;
		return (
			product.sku.toLocaleLowerCase().includes(normalizedQuery) ||
			product.name.toLocaleLowerCase().includes(normalizedQuery)
		);
	});
}

export function toAsciiUpperCase(value: string): string {
	return value.replace(/[a-z]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 32));
}

export function parseProductDraft(draft: ProductDraft): ParseResult<NewProduct, ProductField> {
	const errors: FormErrors<ProductField> = {};
	const sku = toAsciiUpperCase(draft.sku.trim());
	const name = draft.name.trim();
	const rawUnit = draft.unit.trim();
	const unit = normalizeProductUnit(rawUnit);
	const rawCost = (draft.costPrice ?? '').trim();
	const costPriceMinor = rawCost === '' ? 0 : parseDecimalToScaledInteger(rawCost);
	const unitPriceMinor = parseDecimalToScaledInteger(draft.unitPrice);
	const taxRateBps = parseDecimalToScaledInteger(draft.taxRate);
	const reorderLevel = parseNonNegativeInteger(draft.reorderLevel);

	if (!sku) errors.sku = 'SKU is required';
	else if (characterCount(sku) > MAX_SKU_CHARS) errors.sku = 'SKU cannot exceed 64 characters';
	if (!name) errors.name = 'Product name is required';
	else if (characterCount(name) > MAX_NAME_CHARS)
		errors.name = 'Product name cannot exceed 200 characters';
	if (!rawUnit) errors.unit = 'Unit is required';
	else if (characterCount(rawUnit) > MAX_UNIT_CHARS)
		errors.unit = 'Unit cannot exceed 32 characters';
	else if (!isValidProductUnit(rawUnit))
		errors.unit =
			'Select a valid Electrical or Plumbing unit (e.g., pcs, box, mm, cm, m, ft, roll, coil, ltr, kg)';
	if (costPriceMinor === null)
		errors.costPrice = 'Enter a valid purchase price with up to 2 decimal places';
	if (unitPriceMinor === null)
		errors.unitPrice = 'Enter a valid price with up to 2 decimal places';
	if (taxRateBps === null || taxRateBps > MAX_TAX_RATE_BPS)
		errors.taxRate = 'Tax rate must be between 0% and 100%';
	if (reorderLevel === null)
		errors.reorderLevel = 'Reorder level must be a non-negative whole number';

	if (Object.keys(errors).length > 0) return { ok: false, errors };
	return {
		ok: true,
		value: {
			sku,
			name,
			unit,
			unitPriceMinor: unitPriceMinor!,
			costPriceMinor: costPriceMinor!,
			taxRateBps: taxRateBps!,
			reorderLevel: reorderLevel!
		}
	};
}

export function parseStockAdjustmentDraft(
	productId: string,
	draft: StockAdjustmentDraft
): ParseResult<StockAdjustment, StockAdjustmentField> {
	const errors: FormErrors<StockAdjustmentField> = {};
	const quantity = parseNonNegativeInteger(draft.quantity);
	const reason = draft.reason.trim();

	if (quantity === null || quantity === 0)
		errors.quantity = 'Quantity must be a positive whole number';
	if (!reason) errors.reason = 'Reason is required';
	else if (characterCount(reason) > MAX_REASON_CHARS)
		errors.reason = 'Reason cannot exceed 500 characters';

	if (Object.keys(errors).length > 0) return { ok: false, errors };
	return {
		ok: true,
		value: {
			productId,
			quantityDelta: draft.direction === 'out' ? -quantity! : quantity!,
			reason
		}
	};
}

function parseDecimalToScaledInteger(value: string): number | null {
	const normalized = value.trim();
	if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
	const [whole, fraction = ''] = normalized.split('.');
	const scaled = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
	return Number.isSafeInteger(scaled) ? scaled : null;
}

function parseNonNegativeInteger(value: string): number | null {
	const normalized = value.trim();
	if (!/^\d+$/.test(normalized)) return null;
	const parsed = Number(normalized);
	return Number.isSafeInteger(parsed) ? parsed : null;
}

function characterCount(value: string): number {
	return Array.from(value).length;
}
