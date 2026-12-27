import type { NewProduct, Product, StockAdjustment } from '../../domain';

export type StockStatus = 'OK' | 'Low' | 'Out';

export interface ProductDraft {
	sku: string;
	name: string;
	unit: string;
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
	const unit = draft.unit.trim();
	const unitPriceMinor = parseDecimalToScaledInteger(draft.unitPrice);
	const taxRateBps = parseDecimalToScaledInteger(draft.taxRate);
	const reorderLevel = parseNonNegativeInteger(draft.reorderLevel);

	if (!sku) errors.sku = 'SKU is required';
	else if (characterCount(sku) > MAX_SKU_CHARS) errors.sku = 'SKU cannot exceed 64 characters';
	if (!name) errors.name = 'Product name is required';
	else if (characterCount(name) > MAX_NAME_CHARS)
		errors.name = 'Product name cannot exceed 200 characters';
	if (!unit) errors.unit = 'Unit is required';
	else if (characterCount(unit) > MAX_UNIT_CHARS) errors.unit = 'Unit cannot exceed 32 characters';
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
