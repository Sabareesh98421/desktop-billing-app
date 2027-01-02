/**
 * Minor currency units (integer paise/cents) — NEVER use floating-point for money.
 */
export type MinorUnits = number;

export type PartyType = 'customer' | 'supplier' | 'both';
export type StockDirection = 'in' | 'out';
export type InvoiceStatus = 'draft' | 'posted' | 'reversed';
export type UserRole = 'superadmin' | 'admin' | 'accountant' | 'cashier';

export interface AuthUser {
	id: string;
	name: string;
	mobile: string;
	role: UserRole;
	isActive: boolean;
	createdAt: string;
}

export interface NewUser {
	name: string;
	mobile: string;
	role: UserRole;
}

export interface AuthSession {
	sessionId: string;
	userId: string;
	userName: string;
	mobile: string;
	role: UserRole;
	safeMode: boolean;
	expiresAt: string;
}

export interface AuthStatus {
	session: AuthSession | null;
	superadminConfigured: boolean;
	safeModeOtpConfigured: boolean;
}

export interface IssuedOtp {
	mobile: string;
	userName: string;
	otp: string;
	expiresAt: string;
}
export type TaxPricingMode = 'exclusive' | 'inclusive';
export type GstSplitMode = 'equal' | 'custom';

export interface NewParty {
	name: string;
	partyType: PartyType;
	contact: string;
	openingBalanceMinor: MinorUnits;
}

export interface Party {
	id: string;
	name: string;
	partyType: PartyType;
	contact: string;
	openingBalanceMinor: MinorUnits;
	createdAt: string;
	deletedAt?: string | null;
}

export type PaymentDirection = 'in' | 'out';

export interface NewPayment {
	partyId: string;
	amountMinor: MinorUnits;
	direction: PaymentDirection;
	method: string;
	linkedInvoiceId?: string | null;
}

export interface Payment {
	id: string;
	partyId: string;
	partyName: string;
	amountMinor: MinorUnits;
	direction: PaymentDirection;
	method: string;
	linkedInvoiceId: string | null;
	createdAt: string;
}

export interface NewSupplierBill {
	partyId: string;
	amountMinor: MinorUnits;
	reference: string;
}

export interface LedgerEntry {
	id: string;
	partyId: string;
	debitMinor: MinorUnits;
	creditMinor: MinorUnits;
	runningBalanceMinor: MinorUnits;
	refType: string;
	refId: string;
	createdAt: string;
}

export interface PartyBalance {
	party: Party;
	currentBalanceMinor: MinorUnits;
	totalDebitMinor: MinorUnits;
	totalCreditMinor: MinorUnits;
	lastActivityAt: string | null;
}

export interface NewProduct {
	sku: string;
	name: string;
	unit: string;
	unitPriceMinor: MinorUnits;
	costPriceMinor?: MinorUnits;
	taxRateBps: number;
	reorderLevel: number;
	initialStock?: number;
	purchaseTaxRateBps?: number;
	purchaseTaxMinor?: MinorUnits;
	taxInclusive?: boolean;
}

export interface UpdateProduct extends NewProduct {
	id: string;
}

export interface StockAdjustment {
	productId: string;
	quantityDelta: number;
	reason: string;
	unitCostMinor?: MinorUnits;
	purchaseTaxRateBps?: number;
	purchaseTaxMinor?: MinorUnits;
	taxInclusive?: boolean;
}

export interface Product {
	id: string;
	sku: string;
	name: string;
	unit: string;
	unitPriceMinor: MinorUnits;
	costPriceMinor: MinorUnits;
	taxRateBps: number; // basis points (e.g., 1800 = 18.00%)
	reorderLevel: number;
	stockOnHand: number;
	deletedAt?: string | null;
}

export interface StockMovement {
	id: string;
	productId: string;
	quantityDelta: number;
	reason: string;
	refId: string | null;
	balanceAfter: number;
	createdAt: string;
	unitCostMinor?: MinorUnits;
	purchaseTaxRateBps?: number;
	purchaseTaxMinor?: MinorUnits;
	taxInclusive?: boolean;
}

export interface GstSlab {
	id: string;
	name: string;
	totalRateBps: number;
	sgstRateBps: number;
	cgstRateBps: number;
	isDefault: boolean;
}

export type GstScope = 'per-product' | 'whole-bill';

export interface TaxSettings {
	companyName: string;
	phone: string;
	address: string;
	homeState: string;
	gstin: string;
	pricingMode: TaxPricingMode;
	gstScope: GstScope;
	splitMode: GstSplitMode;
	sgstShareBps: number;
	cgstShareBps: number;
	sgstFormula: string;
	cgstFormula: string;
	igstFormula: string;
	roundToRupee: boolean;
	slabs: GstSlab[];
}

export interface GstBreakdown {
	taxableMinor: MinorUnits;
	sgstMinor: MinorUnits;
	cgstMinor: MinorUnits;
	igstMinor: MinorUnits;
	totalTaxMinor: MinorUnits;
	totalMinor: MinorUnits;
}

export interface NewInvoiceLine {
	productId: string;
	quantity: number;
}

export type InvoiceTaxMode = 'intra-state' | 'inter-state' | 'none';

export interface NewInvoice {
	partyId: string;
	taxMode: InvoiceTaxMode;
	lines: NewInvoiceLine[];
}

export interface InvoiceLine {
	id: string;
	productId: string;
	sku: string;
	name: string;
	unit: string;
	quantity: number;
	unitPriceMinor: MinorUnits;
	taxRateBps: number;
	lineTotalMinor: MinorUnits;
}

export interface Invoice {
	id: string;
	displayNumber: string | null;
	partyId: string;
	partyName: string;
	lines: InvoiceLine[];
	subtotalMinor: MinorUnits;
	taxTotalMinor: MinorUnits;
	grandTotalMinor: MinorUnits;
	status: InvoiceStatus;
	reversalOfId: string | null;
	createdAt: string;
	deletedAt?: string | null;
}

export interface NotificationSettings {
	pushEnabled: boolean;
	alertOnLowStock: boolean;
	alertOnOutOfStock: boolean;
	dailySummary: boolean;
	emailEnabled: boolean;
	emailRecipient: string;
	smtpHost: string;
	smtpPort: number;
	telegramEnabled: boolean;
	telegramChatId: string;
}

export interface HealthStatus {
	status: string;
	dbDriver: string;
	schemaReady: boolean;
}
