/**
 * Minor currency units (integer paise/cents) — NEVER use floating-point for money.
 */
export type MinorUnits = number;

export type PartyType = 'customer' | 'supplier' | 'both';
export type StockDirection = 'in' | 'out';
export type InvoiceStatus = 'draft' | 'posted' | 'reversed';
export type UserRole = 'cashier' | 'accountant' | 'admin';

export interface Party {
	id: string;
	name: string;
	partyType: PartyType;
	contact: string;
	openingBalanceMinor: MinorUnits;
	createdAt: string;
}

export interface NewProduct {
	sku: string;
	name: string;
	unit: string;
	unitPriceMinor: MinorUnits;
	taxRateBps: number;
	reorderLevel: number;
}

export interface StockAdjustment {
	productId: string;
	quantityDelta: number;
	reason: string;
}

export interface Product {
	id: string;
	sku: string;
	name: string;
	unit: string;
	unitPriceMinor: MinorUnits;
	taxRateBps: number; // basis points (e.g., 1800 = 18.00%)
	reorderLevel: number;
	stockOnHand: number;
}

export interface InvoiceLine {
	productId: string;
	sku: string;
	name: string;
	quantity: number;
	unitPriceMinor: MinorUnits;
	taxRateBps: number;
	lineTotalMinor: MinorUnits;
}

export interface Invoice {
	id: string;
	displayNumber: string | null;
	partyId: string;
	lines: InvoiceLine[];
	subtotalMinor: MinorUnits;
	taxTotalMinor: MinorUnits;
	grandTotalMinor: MinorUnits;
	status: InvoiceStatus;
	createdAt: string;
}

export interface HealthStatus {
	status: string;
	dbDriver: string;
	schemaReady: boolean;
}
