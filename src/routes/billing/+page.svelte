<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import ArrowRightLeft from '@lucide/svelte/icons/arrow-right-left';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import CopyPlus from '@lucide/svelte/icons/copy-plus';
	import FileSpreadsheet from '@lucide/svelte/icons/file-spreadsheet';
	import Keyboard from '@lucide/svelte/icons/keyboard';
	import Pause from '@lucide/svelte/icons/pause';
	import Phone from '@lucide/svelte/icons/phone';
	import Pin from '@lucide/svelte/icons/pin';
	import Printer from '@lucide/svelte/icons/printer';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import ScanBarcode from '@lucide/svelte/icons/scan-barcode';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import UserSearch from '@lucide/svelte/icons/user-search';
	import X from '@lucide/svelte/icons/x';
	import AppShell from '$lib/components/app-shell.svelte';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import type { Invoice, InvoiceTaxMode, Party, Product, TaxSettings } from '$lib/domain';
	import { tr } from '$lib/i18n/state.svelte';
	import {
		appendEmergencyOfflineBill,
		buildFullExcelFallbackWorkbook,
		loadEmergencyOfflineBills,
		loadOfflineFallbackSnapshot,
		saveOfflineFallbackSnapshot
	} from '$lib/features/backup';
	import {
		InvoiceDocumentDialog,
		buildEscPosReceiptBytes,
		buildEstimationBill,
		clearActiveDraft,
		createInvoice,
		createParty,
		defaultCheatSheetConfig,
		deleteEstimation,
		discardHeldBill,
		downloadBlobFile,
		estimationToBillDraft,
		estimationToPrintableInvoice,
		filterCustomerSuggestions,
		formatInvoiceDate,
		formatInvoiceNumber,
		hasDraftContent,
		holdBillDraft,
		listInvoices,
		listParties,
		loadActiveDraft,
		loadCheatSheetConfig,
		loadEstimations,
		loadHeldBills,
		loadPrinterPreferences,
		matchesCheatSheetShortcut,
		normalizeCheatCode,
		printInvoiceDocument,
		printRawReceipt,
		resolveCustomerMatch,
		resumeHeldBill,
		reverseInvoice,
		saveActiveDraft,
		saveEstimations,
		saveHeldBills,
		searchProductsWithCheatSheet,
		type BillDocumentKind,
		type BillDraft,
		type CheatSheetConfig,
		type EstimationBill,
		type HeldBill
	} from '$lib/features/billing';
	import { formatMinorUnits, formatTaxRate, listProducts } from '$lib/features/inventory';
	import {
		calculateGstBreakdown,
		calculateInvoiceTotals,
		defaultTaxSettings,
		getDefaultSlabRateBps,
		getTaxSettings
	} from '$lib/features/settings';

	interface CartLine {
		product: Product;
		quantity: number;
	}

	const invoiceDateLabel = new Intl.DateTimeFormat('en-IN', {
		day: 'numeric',
		month: 'short',
		year: 'numeric'
	}).format(new Date());

	let products = $state<Product[]>([]);
	let parties = $state<Party[]>([]);
	let invoices = $state<Invoice[]>([]);
	let taxSettings = $state<TaxSettings>(defaultTaxSettings());

	let customerName = $state('');
	let customerPhone = $state('');
	let activeCustomerField = $state<'name' | 'phone' | null>(null);
	let activeCustomerIndex = $state(0);
	let billMode = $state<BillDocumentKind>('invoice');
	let taxMode = $state<InvoiceTaxMode>('intra-state');
	let productQuery = $state('');
	let searchFocused = $state(false);
	let activeResultIndex = $state(0);
	let searchInput = $state<HTMLInputElement | null>(null);
	let searchVisibleCount = $state(25);
	let cheatSheet = $state<CheatSheetConfig>(defaultCheatSheetConfig());
	let cheatSheetOpen = $state(false);
	let cheatQuery = $state('');
	let cheatInput = $state<HTMLInputElement | null>(null);
	let cheatVisibleCount = $state(30);
	let estVisibleCount = $state(20);
	let invVisibleCount = $state(20);
	let clonedFromBillNumber = $state<string | null>(null);
	let cart = $state<CartLine[]>([]);
	let heldBills = $state<HeldBill[]>([]);
	let estimations = $state<EstimationBill[]>([]);
	let draftHydrated = $state(false);
	let expandedLineId = $state<string | null>(null);

	let loading = $state(true);
	let submitting = $state(false);
	let reversingId = $state<string | null>(null);
	let errorMessage = $state('');
	let sqliteFallbackAvailable = $state(false);
	let successMessage = $state('');
	let activeDocInvoice = $state<Invoice | null>(null);
	let activeDocKind = $state<BillDocumentKind>('invoice');
	let activeDocContact = $state('');
	let activeDocValidDays = $state(7);
	let docDialogOpen = $state(false);
	let undoRemoved = $state<{ line: CartLine; timer: ReturnType<typeof setTimeout> } | null>(null);

	let partyContactById = $derived(new Map(parties.map((p) => [p.id, p.contact])));

	function openInvoiceDocument(invoice: Invoice) {
		activeDocInvoice = invoice;
		activeDocKind = 'invoice';
		activeDocContact = partyContactById.get(invoice.partyId) ?? '';
		activeDocValidDays = 7;
		docDialogOpen = true;
	}

	function openEstimationDocument(est: EstimationBill) {
		activeDocInvoice = estimationToPrintableInvoice(est);
		activeDocKind = 'estimation';
		activeDocContact = est.customerPhone;
		activeDocValidDays = est.validDays;
		docDialogOpen = true;
	}

	let isEstimationMode = $derived(billMode === 'estimation');
	let hasStockError = $derived(
		!isEstimationMode && cart.some((item) => item.quantity > item.product.stockOnHand)
	);

	let customerMatch = $derived(resolveCustomerMatch(parties, customerName, customerPhone));
	let customerSuggestions = $derived(
		activeCustomerField ? filterCustomerSuggestions(parties, customerName, customerPhone) : []
	);

	let reversedInvoiceIds = $derived(
		new Set(invoices.map((i) => i.reversalOfId).filter((id): id is string => Boolean(id)))
	);

	let matchingProductItems = $derived.by(() => {
		const q = productQuery.trim();
		if (!q && !searchFocused) return [];
		return searchProductsWithCheatSheet(products, q, cheatSheet);
	});
	let visibleSearchItems = $derived(matchingProductItems.slice(0, searchVisibleCount));

	let cheatSheetItems = $derived(
		searchProductsWithCheatSheet(products, cheatQuery, cheatSheet)
	);
	let visibleCheatItems = $derived(cheatSheetItems.slice(0, cheatVisibleCount));
	let mappedCheatCount = $derived(Object.keys(cheatSheet.entries).length);
	let visibleEstimations = $derived(estimations.slice(0, estVisibleCount));
	let visibleInvoices = $derived(invoices.slice(0, invVisibleCount));

	let isWholeBillGst = $derived(taxSettings.gstScope === 'whole-bill' && taxMode !== 'none');

	let totals = $derived.by(() =>
		calculateInvoiceTotals(
			cart.map((item) => ({
				unitPriceMinor: item.product.unitPriceMinor,
				quantity: item.quantity,
				taxRateBps: item.product.taxRateBps
			})),
			taxMode,
			taxSettings
		)
	);

	$effect(() => {
		if (!draftHydrated) return;
		saveActiveDraft({
			customerName,
			customerPhone,
			taxMode,
			items: cart.map((c) => ({ productId: c.product.id, quantity: c.quantity }))
		});
	});

	onMount(() => {
		heldBills = loadHeldBills();
		estimations = loadEstimations();
		cheatSheet = loadCheatSheetConfig();
		void loadAll();
		const syncTax = async () => {
			const taxRes = await getTaxSettings();
			if (taxRes.ok) taxSettings = taxRes.data;
		};
		const syncCheatSheet = () => {
			cheatSheet = loadCheatSheetConfig();
		};
		window.addEventListener('desktop-billing:tax-changed', syncTax);
		window.addEventListener('desktop-billing:cheat-sheet-changed', syncCheatSheet);
		window.addEventListener('storage', syncCheatSheet);
		window.addEventListener('focus', syncTax);
		return () => {
			window.removeEventListener('desktop-billing:tax-changed', syncTax);
			window.removeEventListener('desktop-billing:cheat-sheet-changed', syncCheatSheet);
			window.removeEventListener('storage', syncCheatSheet);
			window.removeEventListener('focus', syncTax);
		};
	});

	onDestroy(() => {
		if (undoRemoved) clearTimeout(undoRemoved.timer);
	});

	async function loadAll() {
		loading = true;
		errorMessage = '';
		const [prodRes, partyRes, invRes, taxRes] = await Promise.all([
			listProducts(),
			listParties(),
			listInvoices(),
			getTaxSettings()
		]);
		loading = false;
		if (!prodRes.ok || !partyRes.ok || !invRes.ok || !taxRes.ok) {
			errorMessage = 'Local billing service is unavailable. Please reopen the desktop application.';
			return;
		}
		products = prodRes.data;
		parties = partyRes.data;
		invoices = invRes.data;
		taxSettings = taxRes.data;
		sqliteFallbackAvailable = false;

		// Keep a fresh local recovery mirror in case SQLite ever becomes unavailable
		const prevSnap = loadOfflineFallbackSnapshot();
		saveOfflineFallbackSnapshot({
			capturedAt: new Date().toISOString(),
			companyName: taxRes.data.companyName || 'SVP',
			products: prodRes.data,
			invoices: invRes.data,
			partyBalances: prevSnap?.partyBalances ?? [],
			stockMovements: prevSnap?.stockMovements ?? [],
			ledgerEntries: prevSnap?.ledgerEntries ?? []
		});

		if (!draftHydrated) {
			const saved = loadActiveDraft();
			if (saved) {
				customerName = saved.customerName;
				customerPhone = saved.customerPhone;
				taxMode = saved.taxMode;
				const productMap = new Map(products.map((p) => [p.id, p]));
				cart = saved.items
					.map((item) => {
						const product = productMap.get(item.productId);
						return product ? { product, quantity: Math.max(1, item.quantity) } : null;
					})
					.filter((line): line is CartLine => line !== null);
			}
			draftHydrated = true;
		}
	}

	function selectCustomerSuggestion(party: Party) {
		customerName = party.name;
		customerPhone = party.contact;
		activeCustomerField = null;
		activeCustomerIndex = 0;
	}

	function fillWalkInCustomer() {
		customerName = 'Walk-in customer';
		customerPhone = '';
		activeCustomerField = null;
	}

	function handleCustomerKeydown(field: 'name' | 'phone', event: KeyboardEvent) {
		if (event.key === 'ArrowDown' && customerSuggestions.length > 0) {
			event.preventDefault();
			activeCustomerField = field;
			activeCustomerIndex = (activeCustomerIndex + 1) % customerSuggestions.length;
		} else if (event.key === 'ArrowUp' && customerSuggestions.length > 0) {
			event.preventDefault();
			activeCustomerField = field;
			activeCustomerIndex =
				(activeCustomerIndex - 1 + customerSuggestions.length) % customerSuggestions.length;
		} else if (event.key === 'Enter' && activeCustomerField && customerSuggestions.length > 0) {
			event.preventDefault();
			selectCustomerSuggestion(customerSuggestions[activeCustomerIndex] ?? customerSuggestions[0]);
		} else if (event.key === 'Escape') {
			activeCustomerField = null;
		}
	}

	function handleCustomerFocusOut(event: FocusEvent) {
		const container = event.currentTarget as HTMLElement | null;
		if (!container?.contains(event.relatedTarget as Node | null)) {
			activeCustomerField = null;
		}
	}

	function addToCart(product: Product, addQty = 1) {
		const step = Math.max(1, Math.trunc(addQty) || 1);
		productQuery = '';
		searchFocused = false;
		activeResultIndex = 0;
		searchVisibleCount = 25;
		if (!isEstimationMode && product.stockOnHand <= 0) {
			errorMessage = `${product.name} is out of stock. Add stock in Inventory first (or switch to Estimation Bill mode to quote it).`;
			return;
		}
		errorMessage = '';
		const existing = cart.find((c) => c.product.id === product.id);
		if (existing) {
			const nextQty = existing.quantity + step;
			if (isEstimationMode || nextQty <= product.stockOnHand) {
				cart = cart.map((c) =>
					c.product.id === product.id ? { ...c, quantity: nextQty } : c
				);
			} else {
				errorMessage = `Only ${product.stockOnHand} ${product.unit} available in stock for ${product.name}.`;
			}
			return;
		}
		if (!isEstimationMode && step > product.stockOnHand) {
			cart = [...cart, { product, quantity: product.stockOnHand }];
			errorMessage = `Added available ${product.stockOnHand} ${product.unit} for ${product.name} (quick qty ${step} exceeded stock).`;
			return;
		}
		cart = [...cart, { product, quantity: step }];
	}

	function handleInfiniteScroll(
		event: Event,
		currentCount: number,
		totalCount: number,
		step: number,
		setter: (next: number) => void
	) {
		if (currentCount >= totalCount) return;
		const el = event.currentTarget as HTMLElement | null;
		if (!el) return;
		if (el.scrollTop + el.clientHeight >= el.scrollHeight - 48) {
			setter(Math.min(totalCount, currentCount + step));
		}
	}

	function toggleCheatSheet() {
		cheatSheetOpen = !cheatSheetOpen;
		if (cheatSheetOpen) {
			cheatVisibleCount = 30;
			setTimeout(() => cheatInput?.focus(), 0);
		}
	}

	/**
	 * Issue #60: Clone any past bill (posted/paid/reversed) into a BRAND-NEW bill draft.
	 * Original bills are NEVER mutated in-place (preserves PII accountability & append-only audit trail).
	 */
	function handleUseAsNewBill(inv: Invoice) {
		errorMessage = '';
		successMessage = '';
		const productMap = new Map(products.map((p) => [p.id, p]));
		const resolved: CartLine[] = [];
		let skippedCount = 0;
		for (const line of inv.lines) {
			const liveProduct = productMap.get(line.productId);
			if (liveProduct) {
				resolved.push({ product: liveProduct, quantity: Math.max(1, line.quantity) });
			} else {
				skippedCount += 1;
			}
		}
		billMode = 'invoice';
		customerName = inv.partyName;
		customerPhone = partyContactById.get(inv.partyId) ?? '';
		cart = resolved;
		expandedLineId = null;
		const billNo = formatInvoiceNumber(inv);
		clonedFromBillNumber = billNo;
		successMessage =
			skippedCount > 0
				? `Created NEW bill draft from ${billNo} (${skippedCount} removed SKU(s) skipped). Original bill remains unchanged — review customer & stock before saving.`
				: `Created NEW bill draft from ${billNo}. Original bill remains immutable — edit customer or items and click Save Invoice (F9).`;
		if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
	}

	function syncQuantityLive(productId: string, rawQty: string) {
		const trimmed = rawQty.trim();
		if (trimmed === '') return;
		const parsed = Number(trimmed);
		if (!Number.isSafeInteger(parsed) || parsed <= 0) return;
		errorMessage = '';
		cart = cart.map((c) => (c.product.id === productId ? { ...c, quantity: parsed } : c));
	}

	function commitQuantity(productId: string, rawQty: string, inputEl: HTMLInputElement) {
		const item = cart.find((c) => c.product.id === productId);
		if (!item) return;
		const parsed = Number(rawQty.trim());
		if (!Number.isSafeInteger(parsed) || parsed <= 0) {
			inputEl.value = String(item.quantity);
			return;
		}
		errorMessage = '';
		cart = cart.map((c) => (c.product.id === productId ? { ...c, quantity: parsed } : c));
	}

	function removeFromCart(productId: string) {
		const removed = cart.find((c) => c.product.id === productId);
		cart = cart.filter((c) => c.product.id !== productId);
		if (expandedLineId === productId) expandedLineId = null;
		if (!removed) return;
		if (undoRemoved) clearTimeout(undoRemoved.timer);
		const timer = setTimeout(() => {
			undoRemoved = null;
		}, 5000);
		undoRemoved = { line: removed, timer };
	}

	function undoRemove() {
		if (!undoRemoved) return;
		clearTimeout(undoRemoved.timer);
		const line = undoRemoved.line;
		undoRemoved = null;
		if (!cart.some((c) => c.product.id === line.product.id)) {
			cart = [...cart, line];
		}
	}

	function handleSaveEstimation() {
		errorMessage = '';
		successMessage = '';
		if (!customerName.trim()) {
			errorMessage =
				'Enter a customer name (or click Walk-in customer) before saving an estimation bill.';
			return;
		}
		if (cart.length === 0) {
			errorMessage = 'Add at least one product to prepare an estimation bill.';
			return;
		}
		const est = buildEstimationBill({
			customerName,
			customerPhone,
			taxMode,
			items: cart,
			taxSettings,
			existing: estimations
		});
		estimations = [est, ...estimations];
		saveEstimations(estimations);
		if (undoRemoved) {
			clearTimeout(undoRemoved.timer);
			undoRemoved = null;
		}
		cart = [];
		expandedLineId = null;
		customerName = '';
		customerPhone = '';
		taxMode = 'intra-state';
		clonedFromBillNumber = null;
		clearActiveDraft();
		openEstimationDocument(est);
		successMessage = `Estimation ${est.estimateNumber} saved (₹${formatMinorUnits(est.grandTotalMinor)}). No stock or ledger affected.`;
	}

	function handleConvertEstimationToInvoice(est: EstimationBill) {
		errorMessage = '';
		successMessage = '';
		const draft = estimationToBillDraft(est);
		const productMap = new Map(products.map((p) => [p.id, p]));
		const resolved: CartLine[] = [];
		let missingCount = 0;
		for (const item of draft.items) {
			const product = productMap.get(item.productId);
			if (product) {
				resolved.push({ product, quantity: item.quantity });
			} else {
				missingCount += 1;
			}
		}
		billMode = 'invoice';
		customerName = draft.customerName;
		customerPhone = draft.customerPhone;
		taxMode = draft.taxMode;
		cart = resolved;
		expandedLineId = null;
		successMessage =
			missingCount > 0
				? `Loaded ${est.estimateNumber} into Tax Invoice mode (${missingCount} deleted item(s) skipped). Review stock & click Save Invoice (F9).`
				: `Loaded ${est.estimateNumber} into Tax Invoice mode. Review stock & click Save Invoice (F9).`;
	}

	function handleDeleteEstimation(id: string) {
		estimations = deleteEstimation(estimations, id);
		saveEstimations(estimations);
	}

	async function handlePrimarySave() {
		if (isEstimationMode) {
			handleSaveEstimation();
			return;
		}
		await handleSaveInvoice();
	}

	async function handleSaveInvoice() {
		if (submitting || loading) return;
		errorMessage = '';
		successMessage = '';
		const match = resolveCustomerMatch(parties, customerName, customerPhone);
		if (match.kind === 'empty') {
			errorMessage = 'Enter a customer name (or click Walk-in customer) before saving an invoice.';
			return;
		}
		if (cart.length === 0) {
			errorMessage = 'Add at least one product to the billing counter.';
			return;
		}
		if (hasStockError) {
			errorMessage = 'Adjust highlighted line quantities to available stock before saving.';
			return;
		}
		submitting = true;
		let partyId = '';
		if (match.kind === 'existing') {
			partyId = match.party.id;
		} else {
			const created = await createParty({
				name: match.name,
				partyType: 'customer',
				contact: match.contact,
				openingBalanceMinor: 0
			});
			if (!created.ok) {
				submitting = false;
				errorMessage = created.error.message;
				return;
			}
			parties = [...parties, created.data];
			partyId = created.data.id;
		}

		const res = await createInvoice({
			partyId,
			taxMode,
			lines: cart.map((c) => ({ productId: c.product.id, quantity: c.quantity }))
		});
		submitting = false;
		if (!res.ok) {
			errorMessage = res.error.message;
			if (res.error.code === 'DATABASE_ERROR' || res.error.code === 'IPC_ERROR') {
				sqliteFallbackAvailable = true;
			}
			return;
		}
		sqliteFallbackAvailable = false;
		if (undoRemoved) {
			clearTimeout(undoRemoved.timer);
			undoRemoved = null;
		}
		cart = [];
		expandedLineId = null;
		customerName = '';
		customerPhone = '';
		taxMode = 'intra-state';
		clonedFromBillNumber = null;
		clearActiveDraft();
		await loadAll();
		if (!errorMessage) {
			openInvoiceDocument(res.data);
			const printerPrefs = loadPrinterPreferences();
			if (printerPrefs.autoPrintOnSave) {
				const contact = partyContactById.get(res.data.partyId) ?? '';
				const ctx = {
					invoice: res.data,
					taxSettings,
					customerContact: contact,
					documentKind: 'invoice' as const,
					footerNote: printerPrefs.footerNote
				};
				if (
					printerPrefs.directThermalPrint &&
					printerPrefs.printerName &&
					(printerPrefs.paperFormat === 'thermal80' || printerPrefs.paperFormat === 'thermal58')
				) {
					const bytes = buildEscPosReceiptBytes(ctx, printerPrefs.paperFormat, printerPrefs.cutPaper);
					const printRes = await printRawReceipt(
						printerPrefs.printerName,
						bytes,
						printerPrefs.copies
					);
					successMessage = printRes.ok
						? `Invoice ${formatInvoiceNumber(res.data)} saved & printed (${printRes.data})`
						: `Invoice ${formatInvoiceNumber(res.data)} saved (auto-print failed: ${printRes.error.message}).`;
					return;
				}
				printInvoiceDocument(ctx, printerPrefs.paperFormat);
			}
			successMessage = `Invoice ${formatInvoiceNumber(res.data)} saved (₹${formatMinorUnits(res.data.grandTotalMinor)}). Stock & ledger updated.`;
		}
	}

	function handleSaveToExcelFallback() {
		if (cart.length === 0) return;
		const itemSummary = cart
			.map((c) => `${c.quantity} ${c.product.unit} ${c.product.name} (${c.product.sku})`)
			.join('; ');
		const nextQueue = appendEmergencyOfflineBill({
			customerName: customerName.trim() || 'Walk-in customer',
			customerPhone: customerPhone.trim(),
			taxMode,
			itemSummary,
			subtotalMinor: totals.taxable,
			taxMinor: totals.sgst + totals.cgst + totals.igst,
			grandTotalMinor: totals.total,
			reason: errorMessage || 'SQLite unavailable'
		});
		const snap = loadOfflineFallbackSnapshot() ?? {
			capturedAt: new Date().toISOString(),
			companyName: taxSettings.companyName || 'SVP',
			products,
			invoices,
			partyBalances: [],
			stockMovements: [],
			ledgerEntries: []
		};
		const xlsxBytes = buildFullExcelFallbackWorkbook(snap, nextQueue);
		const filename = `svp-emergency-fallback-${new Date().toISOString().slice(0, 10)}.xlsx`;
		downloadBlobFile(
			xlsxBytes,
			filename,
			'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
		);
		sqliteFallbackAvailable = false;
		errorMessage = '';
		successMessage = `Saved bill to Neat Excel Fallback (${nextQueue.length} queued) and downloaded ${filename}.`;
	}

	async function handleReverse(invoiceId: string) {
		if (reversingId) return;
		reversingId = invoiceId;
		errorMessage = '';
		successMessage = '';
		const res = await reverseInvoice(invoiceId);
		if (!res.ok) {
			reversingId = null;
			errorMessage = res.error.message;
			return;
		}
		await loadAll();
		reversingId = null;
		if (!errorMessage) {
			successMessage = 'Invoice reversed — stock restored and credit entry posted.';
		}
	}

	function currentDraftSnapshot(): BillDraft {
		return {
			customerName,
			customerPhone,
			taxMode,
			items: cart.map((c) => ({ productId: c.product.id, quantity: c.quantity }))
		};
	}

	function handleHoldBill() {
		errorMessage = '';
		successMessage = '';
		const draft = currentDraftSnapshot();
		if (!hasDraftContent(draft)) {
			errorMessage = tr('billing.nothingToHold');
			return;
		}
		heldBills = holdBillDraft(heldBills, draft);
		saveHeldBills(heldBills);
		cart = [];
		expandedLineId = null;
		customerName = '';
		customerPhone = '';
		taxMode = 'intra-state';
		clonedFromBillNumber = null;
		clearActiveDraft();
		successMessage = tr('billing.billHeldNotice');
	}

	function handleResumeHeld(id: string) {
		errorMessage = '';
		successMessage = '';
		const { resumed, heldBills: nextHeld } = resumeHeldBill(heldBills, id, currentDraftSnapshot());
		if (!resumed) return;
		heldBills = nextHeld;
		saveHeldBills(heldBills);
		customerName = resumed.customerName;
		customerPhone = resumed.customerPhone;
		taxMode = resumed.taxMode;
		const productMap = new Map(products.map((p) => [p.id, p]));
		cart = resumed.items
			.map((item) => {
				const product = productMap.get(item.productId);
				return product ? { product, quantity: Math.max(1, item.quantity) } : null;
			})
			.filter((line): line is CartLine => line !== null);
		expandedLineId = null;
	}

	function handleDiscardHeld(id: string) {
		heldBills = discardHeldBill(heldBills, id);
		saveHeldBills(heldBills);
	}

	function handleKeys(event: KeyboardEvent) {
		if (document.querySelector('[role="dialog"]')) return;
		const target = event.target as HTMLElement | null;
		if (target?.id === 'quick-agent-input' || target?.hasAttribute('data-global-search')) return;
		if (matchesCheatSheetShortcut(event, cheatSheet.shortcutKey)) {
			event.preventDefault();
			toggleCheatSheet();
			return;
		}
		if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
		if (event.key === 'F2') {
			event.preventDefault();
			searchFocused = true;
			searchInput?.focus();
		} else if (event.key === 'F4') {
			event.preventDefault();
			handleHoldBill();
		} else if (event.key === 'F9') {
			event.preventDefault();
			void handlePrimarySave();
		} else if (event.key === 'Escape' && cheatSheetOpen) {
			cheatSheetOpen = false;
		}
	}

	function handleSearchFocusOut(event: FocusEvent) {
		const container = event.currentTarget as HTMLElement | null;
		if (!container?.contains(event.relatedTarget as Node | null)) {
			searchFocused = false;
		}
	}

	function lineBreakdown(item: CartLine) {
		const effectiveRate = taxMode === 'none' ? 0 : item.product.taxRateBps;
		return calculateGstBreakdown(
			item.product.unitPriceMinor * item.quantity,
			effectiveRate,
			taxMode === 'inter-state',
			taxSettings
		);
	}
</script>

<svelte:head>
	<title>{tr('billing.title')} · Desktop Billing</title>
</svelte:head>
<svelte:window onkeydown={handleKeys} />

<AppShell title={tr('billing.title')} subtitle={tr('billing.title')} currentPath="/billing">
	<div class="flex flex-col gap-gutter-md">
		<!-- Stitch Page Header -->
		<div class="flex flex-wrap items-center justify-between gap-gutter-md">
			<div class="flex flex-wrap items-center gap-gutter-sm">
				<h1 class="font-heading text-headline-lg font-bold text-on-surface">
					{isEstimationMode ? 'Estimation Bill' : tr('billing.title')}
				</h1>
				<span
					class="tabular-mono rounded-sm px-gutter-sm py-0.5 text-mono-sm {isEstimationMode
						? 'bg-warning-container text-on-warning-container'
						: 'bg-surface-container text-on-surface-variant'}"
				>
					{isEstimationMode ? 'Quotation · No stock deducted' : tr('billing.new')} · {taxMode === 'intra-state' ? 'GST' : taxMode === 'inter-state' ? 'IGST' : tr('billing.nonGst')}
					{#if taxSettings.gstScope === 'whole-bill' && taxMode !== 'none'}
						· Bill {formatTaxRate(getDefaultSlabRateBps(taxSettings))}
					{/if}
				</span>
			</div>

			<div class="flex flex-wrap items-center gap-gutter-md">
				<!-- Document Kind Toggle: Tax Invoice vs Estimation Bill -->
				<div
					class="inline-flex rounded-sm border border-outline-variant bg-surface p-0.5"
					role="group"
					aria-label="Bill document type"
				>
					<button
						type="button"
						aria-pressed={!isEstimationMode}
						onclick={() => {
							billMode = 'invoice';
							errorMessage = '';
						}}
						class="cursor-pointer rounded-sm px-gutter-sm py-1 text-label-sm font-semibold transition-colors {!isEstimationMode
							? 'bg-primary text-on-primary'
							: 'text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface'}"
					>
						Tax Invoice
					</button>
					<button
						type="button"
						aria-pressed={isEstimationMode}
						onclick={() => {
							billMode = 'estimation';
							errorMessage = '';
						}}
						class="cursor-pointer rounded-sm px-gutter-sm py-1 text-label-sm font-semibold transition-colors {isEstimationMode
							? 'bg-warning text-on-warning'
							: 'text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface'}"
					>
						Estimation Bill
					</button>
				</div>

				<!-- Compact 3-way Tax Mode Toggle (crisp contrast) -->
				<div
					class="inline-flex rounded-sm border border-outline-variant bg-surface p-0.5"
					role="group"
					aria-label="Invoice tax mode"
				>
					{#each [
						{ id: 'intra-state', label: 'GST (SGST+CGST)' },
						{ id: 'inter-state', label: 'IGST' },
						{ id: 'none', label: tr('billing.nonGst') }
					] as mode (mode.id)}
						<button
							type="button"
							aria-pressed={taxMode === mode.id}
							onclick={() => (taxMode = mode.id as InvoiceTaxMode)}
							class="cursor-pointer rounded-sm px-gutter-sm py-1 text-label-sm font-semibold transition-colors {taxMode ===
							mode.id
								? 'bg-primary text-on-primary'
								: 'text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface'}"
						>
							{mode.label}
						</button>
					{/each}
				</div>

				{#if cheatSheet.showBarInBilling}
					<Button
						type="button"
						size="sm"
						variant={cheatSheetOpen ? 'default' : 'outline'}
						class="h-8 rounded-sm {cheatSheetOpen ? '' : 'bg-surface'}"
						onclick={toggleCheatSheet}
					>
						<Keyboard class="size-3.5" />
						<span>Cheat Sheet</span>
						<kbd class="tabular-mono rounded-sm border border-outline-variant/60 bg-surface-container/80 px-1 text-mono-sm text-on-surface">
							{cheatSheet.shortcutKey}
						</kbd>
					</Button>
				{/if}

				<span class="hidden text-body-sm text-on-surface-variant lg:inline">
					<kbd class="tabular-mono rounded-sm border border-outline-variant bg-surface-container px-1.5 py-0.5 text-mono-sm">F2</kbd>
					{tr('billing.addItem')}
					<span class="mx-1.5">·</span>
					<kbd class="tabular-mono rounded-sm border border-outline-variant bg-surface-container px-1.5 py-0.5 text-mono-sm">F9</kbd>
					{tr('billing.saveInvoice')}
				</span>
			</div>
		</div>

		{#if errorMessage}
			<div class="flex flex-wrap items-center justify-between gap-gutter-sm rounded-card border border-error bg-error-container p-gutter-md text-body-sm text-on-error-container" role="alert">
				<span>{errorMessage}</span>
				{#if sqliteFallbackAvailable && cart.length > 0}
					<Button
						type="button"
						size="sm"
						variant="outline"
						class="rounded-sm bg-surface text-on-surface"
						onclick={handleSaveToExcelFallback}
					>
						<FileSpreadsheet class="size-4" /> Save to Neat Excel Fallback (.xlsx)
					</Button>
				{/if}
			</div>
		{/if}
		{#if successMessage}
			<div class="flex flex-wrap items-center justify-between gap-gutter-sm rounded-card border border-success bg-success-container p-gutter-md text-body-sm text-on-success-container" role="status">
				<span>{successMessage}</span>
				{#if activeDocInvoice}
					<Button
						type="button"
						size="sm"
						variant="outline"
						class="rounded-sm bg-surface text-on-surface"
						onclick={() => (docDialogOpen = true)}
					>
						<Printer class="size-4" /> Print / PDF / E-Bill
					</Button>
				{/if}
			</div>
		{/if}

		{#if clonedFromBillNumber}
			<div
				class="flex flex-wrap items-center justify-between gap-gutter-sm rounded-card border border-primary/30 bg-primary-tint/45 px-gutter-md py-gutter-sm text-body-sm text-on-primary-tint"
				role="status"
			>
				<span>
					<strong>New Bill Mode:</strong> Items copied from <span class="tabular-mono font-semibold">{clonedFromBillNumber}</span>.
					Original bill remains immutable (no in-place edits).
				</span>
				<div class="flex items-center gap-gutter-xs">
					<Button
						type="button"
						size="sm"
						variant="outline"
						class="h-7 rounded-sm bg-surface text-on-surface"
						onclick={() => {
							customerName = '';
							customerPhone = '';
						}}
					>
						Clear Customer
					</Button>
					<Button
						type="button"
						size="sm"
						variant="outline"
						class="h-7 rounded-sm bg-surface text-on-surface"
						onclick={() => (clonedFromBillNumber = null)}
					>
						Dismiss
					</Button>
				</div>
			</div>
		{/if}

		{#if cheatSheetOpen}
			<section
				aria-label="Quick Product Cheat Sheet"
				class="rounded-card border border-primary/35 bg-surface shadow-xs"
			>
				<div class="flex flex-wrap items-center justify-between gap-gutter-sm border-b border-outline-variant bg-surface-container-low px-gutter-md py-gutter-sm">
					<div class="flex flex-wrap items-center gap-gutter-sm">
						<Keyboard class="size-4 text-primary" aria-hidden="true" />
						<h2 class="font-heading text-title-md font-semibold text-on-surface">
							Quick Product Cheat Sheet
						</h2>
						<span class="tabular-mono rounded-sm bg-primary-tint px-1.5 py-0.5 text-mono-sm text-on-primary-tint">
							{mappedCheatCount} codes · {cheatSheetItems.length} SKUs
						</span>
					</div>
					<div class="flex flex-wrap items-center gap-gutter-xs">
						<input
							bind:this={cheatInput}
							type="search"
							autocomplete="off"
							placeholder="Type unique code (e.g. 1, W1) + Enter…"
							value={cheatQuery}
							oninput={(e) => {
								cheatQuery = e.currentTarget.value;
								cheatVisibleCount = 30;
							}}
							onkeydown={(e) => {
								if (e.key === 'Enter' && cheatSheetItems.length > 0) {
									e.preventDefault();
									const top = cheatSheetItems[0];
									addToCart(top.product, top.entry?.quickQty ?? 1);
									cheatQuery = '';
									cheatVisibleCount = 30;
								} else if (e.key === 'Escape') {
									cheatSheetOpen = false;
								}
							}}
							class="tabular-mono h-8 w-56 rounded-sm border border-outline-variant bg-surface px-2.5 text-mono-sm text-on-surface outline-none focus:border-primary focus:ring-1 focus:ring-primary"
						/>
						<a
							href="/settings#cheatsheet"
							class="inline-flex h-8 items-center rounded-sm border border-outline-variant bg-surface px-2.5 text-label-sm font-semibold text-primary hover:bg-surface-container-low"
						>
							Configure →
						</a>
						<button
							type="button"
							aria-label="Close cheat sheet"
							onclick={() => (cheatSheetOpen = false)}
							class="inline-flex size-8 cursor-pointer items-center justify-center rounded-sm text-on-surface-variant hover:bg-surface-container"
						>
							<X class="size-4" />
						</button>
					</div>
				</div>

				<!-- Capped-height Infinite Scroll grid (never stretches Billing height) -->
				<div
					class="max-h-60 overflow-y-auto p-gutter-sm"
					onscroll={(e) =>
						handleInfiniteScroll(e, cheatVisibleCount, cheatSheetItems.length, 30, (n) => (cheatVisibleCount = n))}
				>
					{#if visibleCheatItems.length === 0}
						<p class="py-gutter-md text-center text-body-sm text-on-surface-variant">
							No products match "{cheatQuery}".
						</p>
					{:else}
						<div class="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
							{#each visibleCheatItems as item (item.product.id)}
								<button
									type="button"
									onclick={() => addToCart(item.product, item.entry?.quickQty ?? 1)}
									class="flex cursor-pointer items-center justify-between gap-2 rounded-sm border border-outline-variant bg-surface px-2.5 py-2 text-left transition-colors hover:border-primary/50 hover:bg-primary-tint/25 {!isEstimationMode &&
									item.product.stockOnHand <= 0
										? 'opacity-60'
										: ''}"
								>
									<div class="flex min-w-0 items-center gap-2">
										{#if item.entry}
											<span class="tabular-mono inline-flex shrink-0 items-center gap-0.5 rounded-sm bg-primary px-1.5 py-0.5 text-mono-sm font-bold text-on-primary">
												{#if item.entry.pinned}
													<Pin class="size-3" aria-hidden="true" />
												{/if}
												{item.entry.code}
											</span>
										{:else}
											<span class="tabular-mono shrink-0 rounded-sm bg-surface-container px-1.5 py-0.5 text-mono-sm text-on-surface-variant">
												—
											</span>
										{/if}
										<div class="min-w-0">
											<div class="truncate text-body-sm font-semibold text-on-surface">{item.product.name}</div>
											<div class="tabular-mono truncate text-mono-sm text-on-surface-variant">
												{item.product.sku} · ₹{formatMinorUnits(item.product.unitPriceMinor)}
											</div>
										</div>
									</div>
									<div class="tabular-mono shrink-0 text-right text-mono-sm">
										<span class={item.product.stockOnHand > 0 ? 'text-success' : 'text-error'}>
											{item.product.stockOnHand} {item.product.unit}
										</span>
										{#if item.entry && item.entry.quickQty > 1}
											<div class="text-label-sm text-primary">+{item.entry.quickQty}</div>
										{/if}
									</div>
								</button>
							{/each}
						</div>
						{#if visibleCheatItems.length < cheatSheetItems.length}
							<p class="tabular-mono pt-2 text-center text-mono-sm text-on-surface-variant">
								Showing {visibleCheatItems.length} of {cheatSheetItems.length} · Scroll for more
							</p>
						{/if}
					{/if}
				</div>
			</section>
		{/if}

		{#if heldBills.length > 0}
			<section
				aria-label={tr('billing.heldBills')}
				class="flex flex-wrap items-center gap-gutter-xs rounded-card border border-primary/25 bg-primary-tint/35 px-gutter-md py-gutter-sm"
			>
				<span class="mr-1 text-label-sm font-semibold text-primary uppercase">
					{tr('billing.heldBills')} ({heldBills.length})
				</span>
				{#each heldBills as hb (hb.id)}
					<div class="inline-flex items-center overflow-hidden rounded-sm border border-primary/30 bg-surface">
						<button
							type="button"
							onclick={() => handleResumeHeld(hb.id)}
							class="flex cursor-pointer items-center gap-1.5 px-2.5 py-1 text-label-sm font-semibold text-on-surface hover:bg-primary-tint/50"
						>
							<span class="max-w-36 truncate">{hb.label}</span>
							<span class="tabular-mono text-mono-sm text-on-surface-variant">
								· {hb.items.length} {tr('billing.items')}
							</span>
						</button>
						<button
							type="button"
							aria-label={`Discard ${hb.label}`}
							onclick={() => handleDiscardHeld(hb.id)}
							class="cursor-pointer border-l border-outline-variant px-1.5 py-1 text-on-surface-variant hover:bg-error-container hover:text-error"
						>
							<X class="size-3.5" aria-hidden="true" />
						</button>
					</div>
				{/each}
			</section>
		{/if}

		<!-- Stitch Top Full-Width Strip: Type-Directly Customer Name & Phone + Terms + Date -->
		<section
			aria-label="Customer details"
			class="flex flex-col justify-between gap-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-md lg:flex-row lg:items-end"
			onfocusout={handleCustomerFocusOut}
		>
			<div class="grid flex-1 grid-cols-1 gap-gutter-md sm:grid-cols-12">
				<div class="relative space-y-gutter-xs sm:col-span-7">
					<div class="flex flex-wrap items-center justify-between gap-gutter-xs">
						<div class="flex items-center gap-gutter-sm">
							<Label for="customer-name-input" class="text-label-lg font-semibold text-on-surface">
								{tr('billing.customerName')}
							</Label>
							{#if customerMatch.kind === 'existing'}
								<span class="rounded-sm bg-success-container px-1.5 py-0.5 text-label-sm font-semibold text-on-success-container">
									{tr('billing.existingCustomer')}
								</span>
							{:else if customerMatch.kind === 'new'}
								<span class="rounded-sm bg-primary-tint px-1.5 py-0.5 text-label-sm font-semibold text-on-primary-tint">
									{customerMatch.reason === 'phone-mismatch'
										? tr('billing.newCustomerDiffPhone')
										: tr('billing.newCustomer')}
								</span>
							{/if}
						</div>
						<button
							type="button"
							onclick={fillWalkInCustomer}
							class="cursor-pointer text-label-sm font-semibold text-primary hover:underline"
						>
							{tr('billing.walkIn')}
						</button>
					</div>

					<div class="relative">
						<UserSearch
							class="pointer-events-none absolute top-1/2 left-gutter-sm size-4 -translate-y-1/2 text-on-surface-variant"
							aria-hidden="true"
						/>
						<Input
							id="customer-name-input"
							type="text"
							role="combobox"
							aria-expanded={activeCustomerField === 'name' && customerSuggestions.length > 0}
							aria-controls="customer-name-suggestions"
							aria-autocomplete="list"
							autocomplete="off"
							placeholder={tr('billing.customerPlaceholder')}
							class="rounded-sm bg-surface pr-9 pl-9"
							bind:value={customerName}
							onfocus={() => {
								activeCustomerField = 'name';
								activeCustomerIndex = 0;
							}}
							oninput={() => {
								activeCustomerField = 'name';
								activeCustomerIndex = 0;
							}}
							onkeydown={(e) => handleCustomerKeydown('name', e)}
						/>
						<button
							type="button"
							tabindex="-1"
							aria-label="Toggle customer name list"
							onmousedown={(e) => e.preventDefault()}
							onclick={() => {
								activeCustomerField = activeCustomerField === 'name' ? null : 'name';
								activeCustomerIndex = 0;
							}}
							class="absolute top-1/2 right-1.5 inline-flex size-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface"
						>
							<ChevronDown
								class="size-4 transition-transform duration-150 {activeCustomerField === 'name'
									? 'rotate-180'
									: ''}"
								aria-hidden="true"
							/>
						</button>
						{#if activeCustomerField === 'name' && customerSuggestions.length > 0}
							<div
								id="customer-name-suggestions"
								role="listbox"
								aria-label="Matching customers by name"
								class="absolute inset-x-0 top-full z-40 mt-1 max-h-56 overflow-y-auto rounded-sm border border-outline-variant bg-surface shadow-sm"
							>
								{#each customerSuggestions as p, idx (p.id)}
									<button
										type="button"
										role="option"
										aria-selected={idx === activeCustomerIndex}
										onmousedown={(e) => e.preventDefault()}
										onclick={() => selectCustomerSuggestion(p)}
										class="flex w-full cursor-pointer items-center justify-between gap-gutter-md px-gutter-md py-2 text-left text-body-sm hover:bg-surface-container-low {idx ===
										activeCustomerIndex
											? 'bg-primary-tint/50'
											: ''}"
									>
										<span class="font-medium text-on-surface">{p.name}</span>
										<span class="tabular-mono text-mono-sm text-on-surface-variant">
											{p.contact || 'No phone'}
										</span>
									</button>
								{/each}
							</div>
						{/if}
					</div>
				</div>

				<div class="relative space-y-gutter-xs sm:col-span-5">
					<Label for="customer-phone-input" class="text-label-lg font-semibold text-on-surface">
						{tr('billing.phoneNumber')}
					</Label>
					<div class="relative">
						<Phone
							class="pointer-events-none absolute top-1/2 left-gutter-sm size-4 -translate-y-1/2 text-on-surface-variant"
							aria-hidden="true"
						/>
						<Input
							id="customer-phone-input"
							type="tel"
							inputmode="tel"
							role="combobox"
							aria-expanded={activeCustomerField === 'phone' && customerSuggestions.length > 0}
							aria-controls="customer-phone-suggestions"
							aria-autocomplete="list"
							autocomplete="off"
							placeholder={tr('billing.phonePlaceholder')}
							class="tabular-mono rounded-sm bg-surface pr-9 pl-9"
							bind:value={customerPhone}
							onfocus={() => {
								activeCustomerField = 'phone';
								activeCustomerIndex = 0;
							}}
							oninput={() => {
								activeCustomerField = 'phone';
								activeCustomerIndex = 0;
							}}
							onkeydown={(e) => handleCustomerKeydown('phone', e)}
						/>
						<button
							type="button"
							tabindex="-1"
							aria-label="Toggle customer phone list"
							onmousedown={(e) => e.preventDefault()}
							onclick={() => {
								activeCustomerField = activeCustomerField === 'phone' ? null : 'phone';
								activeCustomerIndex = 0;
							}}
							class="absolute top-1/2 right-1.5 inline-flex size-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface"
						>
							<ChevronDown
								class="size-4 transition-transform duration-150 {activeCustomerField === 'phone'
									? 'rotate-180'
									: ''}"
								aria-hidden="true"
							/>
						</button>
						{#if activeCustomerField === 'phone' && customerSuggestions.length > 0}
							<div
								id="customer-phone-suggestions"
								role="listbox"
								aria-label="Matching customers by phone"
								class="absolute inset-x-0 top-full z-40 mt-1 max-h-56 overflow-y-auto rounded-sm border border-outline-variant bg-surface shadow-sm"
							>
								{#each customerSuggestions as p, idx (p.id)}
									<button
										type="button"
										role="option"
										aria-selected={idx === activeCustomerIndex}
										onmousedown={(e) => e.preventDefault()}
										onclick={() => selectCustomerSuggestion(p)}
										class="flex w-full cursor-pointer items-center justify-between gap-gutter-md px-gutter-md py-2 text-left text-body-sm hover:bg-surface-container-low {idx ===
										activeCustomerIndex
											? 'bg-primary-tint/50'
											: ''}"
									>
										<span class="tabular-mono font-medium text-on-surface">
											{p.contact || 'No phone'}
										</span>
										<span class="truncate text-on-surface-variant">{p.name}</span>
									</button>
								{/each}
							</div>
						{/if}
					</div>
				</div>
			</div>

			<div class="flex shrink-0 items-center gap-gutter-lg">
				<div>
					<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">{tr('billing.terms')}</span>
					<span class="text-body-md text-on-surface">{tr('billing.immediateCash')}</span>
				</div>
				<div>
					<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">{tr('billing.invoiceDate')}</span>
					<span class="tabular-mono text-mono-sm text-on-surface">{invoiceDateLabel}</span>
				</div>
			</div>
		</section>

		<!-- Stitch Full-Width Line-Item Entry & Table -->
		<section
			aria-label="Invoice line items"
			class="rounded-card border border-outline-variant bg-surface"
		>
			<div
				class="flex flex-col gap-gutter-xs rounded-t-card border-b border-outline-variant bg-surface-container-low p-gutter-md"
				onfocusout={handleSearchFocusOut}
			>
				<div class="flex items-center justify-between gap-gutter-sm">
					<Label for="counter-search" class="text-label-lg font-semibold text-on-surface">
						{tr('billing.addLineItem')}
					</Label>
					<span class="tabular-mono text-mono-sm text-on-surface-variant">
						{tr('billing.f2Hint')}
					</span>
				</div>

				<div class="relative">
					<ScanBarcode
						class="pointer-events-none absolute top-1/2 left-gutter-sm size-4 -translate-y-1/2 text-on-surface-variant"
						aria-hidden="true"
					/>
					<input
						bind:this={searchInput}
						id="counter-search"
						type="search"
						role="combobox"
						aria-expanded={searchFocused || productQuery.trim().length > 0}
						aria-controls="counter-search-results"
						aria-autocomplete="list"
						autocomplete="off"
						placeholder={tr('billing.scanPlaceholder')}
						class="h-10 w-full min-w-0 rounded-sm border border-outline-variant bg-surface pr-3 pl-9 text-base text-on-surface outline-none transition-colors placeholder:text-muted-foreground focus:border-primary focus:ring-1 focus:ring-primary md:text-sm"
						value={productQuery}
						onclick={() => {
							searchFocused = true;
						}}
						onfocus={() => {
							searchFocused = true;
							activeResultIndex = 0;
						}}
						oninput={(e) => {
							productQuery = e.currentTarget.value;
							searchFocused = true;
							activeResultIndex = 0;
							searchVisibleCount = 25;
						}}
						onkeydown={(e) => {
							if (e.key === 'ArrowDown' && visibleSearchItems.length > 0) {
								e.preventDefault();
								searchFocused = true;
								activeResultIndex = (activeResultIndex + 1) % visibleSearchItems.length;
							} else if (e.key === 'ArrowUp' && visibleSearchItems.length > 0) {
								e.preventDefault();
								searchFocused = true;
								activeResultIndex = (activeResultIndex - 1 + visibleSearchItems.length) % visibleSearchItems.length;
							} else if (e.key === 'Enter' && visibleSearchItems.length > 0) {
								e.preventDefault();
								const picked = visibleSearchItems[activeResultIndex] ?? visibleSearchItems[0];
								const exactCode = picked.entry && picked.entry.code === normalizeCheatCode(productQuery);
								addToCart(picked.product, exactCode ? picked.entry!.quickQty : 1);
							} else if (e.key === 'Escape') {
								searchFocused = false;
							}
						}}
					/>

					{#if searchFocused || productQuery.trim().length > 0}
						<div
							id="counter-search-results"
							role="listbox"
							aria-label="Matching products"
							onscroll={(e) =>
								handleInfiniteScroll(
									e,
									searchVisibleCount,
									matchingProductItems.length,
									25,
									(n) => (searchVisibleCount = n)
								)}
							class="absolute inset-x-0 top-full z-40 mt-1 max-h-64 overflow-y-auto rounded-sm border border-outline-variant bg-surface shadow-sm"
						>
							{#if visibleSearchItems.length === 0}
								<div class="flex items-center justify-between gap-gutter-sm px-gutter-md py-gutter-sm text-body-sm text-on-surface-variant">
									<span>
										{productQuery.trim()
											? `No products matching "${productQuery.trim()}".`
											: 'No products in inventory yet.'}
									</span>
									<a href="/" class="text-label-sm font-semibold text-primary hover:underline">
										Open Inventory →
									</a>
								</div>
							{:else}
								<div class="divide-y divide-outline-variant">
									{#each visibleSearchItems as item, idx (item.product.id)}
										{@const p = item.product}
										<button
											type="button"
											role="option"
											aria-selected={idx === activeResultIndex}
											onmousedown={(e) => e.preventDefault()}
											onclick={() => addToCart(p, item.entry?.quickQty ?? 1)}
											class="flex w-full cursor-pointer items-center justify-between gap-gutter-md px-gutter-md py-2 text-left text-body-sm transition-colors hover:bg-surface-container-low {idx ===
											activeResultIndex
												? 'bg-primary-tint/50'
												: ''} {!isEstimationMode && p.stockOnHand <= 0 ? 'opacity-65' : ''}"
										>
											<div class="flex min-w-0 items-center gap-2">
												{#if item.entry}
													<span class="tabular-mono shrink-0 rounded-sm bg-primary px-1.5 py-0.5 text-mono-sm font-bold text-on-primary">
														{item.entry.code}
													</span>
												{/if}
												<span class="truncate font-semibold text-on-surface">{p.name}</span>
												<span class="tabular-mono shrink-0 text-mono-sm text-on-surface-variant">{p.sku}</span>
											</div>
											<div class="tabular-mono flex shrink-0 items-center gap-gutter-md text-mono-sm">
												<span class="text-on-surface">₹{formatMinorUnits(p.unitPriceMinor)}</span>
												<span class={p.stockOnHand > 0 ? 'text-success' : 'text-error'}>
													{p.stockOnHand > 0 ? `${p.stockOnHand} in stock` : 'Out of stock'}
												</span>
											</div>
										</button>
									{/each}
								</div>
								{#if visibleSearchItems.length < matchingProductItems.length}
									<div class="tabular-mono border-t border-outline-variant bg-surface-container-low px-gutter-md py-1.5 text-center text-mono-sm text-on-surface-variant">
										Showing {visibleSearchItems.length} of {matchingProductItems.length} · Scroll for more
									</div>
								{/if}
							{/if}
						</div>
					{/if}
				</div>
			</div>

			<!-- Line Items Table (Stitch full-width columns) -->
			<div class="overflow-x-auto">
				<table class="w-full border-collapse text-left">
					<thead class="border-b border-outline-variant bg-surface-container-low">
						<tr>
							<th scope="col" class="w-10 px-gutter-sm py-gutter-sm"><span class="sr-only">Details</span></th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">{tr('billing.product')}</th>
							<th scope="col" class="w-28 px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">{tr('common.qty')}</th>
							<th scope="col" class="w-32 px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">{tr('billing.unitPrice')}</th>
							<th scope="col" class="w-24 px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">{tr('billing.gst')}</th>
							<th scope="col" class="w-36 px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">{tr('billing.lineTotal')}</th>
							<th scope="col" class="w-12 px-gutter-sm py-gutter-sm"><span class="sr-only">Remove</span></th>
						</tr>
					</thead>
					<tbody class="divide-y divide-outline-variant">
						{#if cart.length === 0}
							<tr>
								<td colspan={7} class="px-gutter-lg py-gutter-xl text-center text-body-sm text-on-surface-variant">
									{tr('billing.emptyCart')}
								</td>
							</tr>
						{:else}
							{#each cart as item (item.product.id)}
								{@const bd = lineBreakdown(item)}
								{@const isOpen = expandedLineId === item.product.id}
								{@const exceedsStock = item.quantity > item.product.stockOnHand}
								{@const overStock = !isEstimationMode && exceedsStock}
								<tr
									class="transition-colors {overStock
										? 'bg-error-container/20 hover:bg-error-container/30'
										: 'hover:bg-surface-container-low'}"
								>
									<td class="px-gutter-sm py-gutter-sm text-center">
										<button
											type="button"
											aria-expanded={isOpen}
											aria-label={`Tax details for ${item.product.name}`}
											onclick={() => (expandedLineId = isOpen ? null : item.product.id)}
											class="inline-flex size-7 cursor-pointer items-center justify-center rounded-sm text-on-surface-variant hover:bg-surface-container hover:text-on-surface"
										>
											<ChevronRight
												class="size-4 transition-transform duration-150 {isOpen ? 'rotate-90' : ''}"
												aria-hidden="true"
											/>
										</button>
									</td>
									<td class="px-gutter-md py-gutter-sm">
										<div class="text-body-md font-semibold text-on-surface">{item.product.name}</div>
										<div class="mt-0.5 flex flex-wrap items-center gap-gutter-sm">
											<span class="tabular-mono text-mono-sm text-on-surface-variant">
												{item.product.sku} · Stock: {item.product.stockOnHand} {item.product.unit}
											</span>
											{#if overStock}
												<span
													id={`stock-err-${item.product.id}`}
													role="alert"
													class="inline-flex items-center gap-1 text-body-sm font-medium text-error"
												>
													<TriangleAlert class="size-3.5" aria-hidden="true" />
													Only {item.product.stockOnHand} {item.product.unit} in stock (requested {item.quantity})
												</span>
											{:else if isEstimationMode && exceedsStock}
												<span class="rounded-sm bg-warning-container px-1.5 py-0.5 text-label-sm font-medium text-on-warning-container">
													Quoted above stock (estimate only)
												</span>
											{/if}
										</div>
									</td>
									<td class="px-gutter-md py-gutter-sm text-right">
										<input
											type="number"
											min={1}
											aria-invalid={overStock}
											aria-describedby={overStock ? `stock-err-${item.product.id}` : undefined}
											aria-label={`Quantity for ${item.product.name}`}
											class="tabular-mono ml-auto h-8 w-20 rounded-sm border bg-surface px-2 text-right text-mono-md focus:ring-1 focus:outline-none {overStock
												? 'border-error text-error focus:border-error focus:ring-error'
												: 'border-outline-variant text-on-surface focus:border-primary focus:ring-primary'}"
											value={item.quantity}
											oninput={(e) => syncQuantityLive(item.product.id, e.currentTarget.value)}
											onchange={(e) => commitQuantity(item.product.id, e.currentTarget.value, e.currentTarget)}
											onblur={(e) => commitQuantity(item.product.id, e.currentTarget.value, e.currentTarget)}
										/>
									</td>
									<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-md text-on-surface">
										₹{formatMinorUnits(item.product.unitPriceMinor)}
									</td>
									<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-sm text-on-surface-variant">
										{#if taxMode === 'none'}
											0%
										{:else if isWholeBillGst}
											<span class="rounded-sm bg-surface-container px-1.5 py-0.5 text-label-sm">Bill</span>
										{:else}
											{formatTaxRate(item.product.taxRateBps)}
										{/if}
									</td>
									<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-md font-semibold text-on-surface">
										₹{formatMinorUnits(taxSettings.gstScope === 'whole-bill' ? item.product.unitPriceMinor * item.quantity : bd.totalMinor)}
									</td>
									<td class="px-gutter-sm py-gutter-sm text-center">
										<button
											type="button"
											aria-label={`Remove ${item.product.name}`}
											onclick={() => removeFromCart(item.product.id)}
											class="inline-flex size-8 cursor-pointer items-center justify-center rounded-sm text-on-surface-variant hover:bg-error-container hover:text-error"
										>
											<Trash2 class="size-4" aria-hidden="true" />
										</button>
									</td>
								</tr>
								{#if isOpen}
									<tr class="bg-surface-container-low">
										<td colspan={7} class="px-gutter-xl py-gutter-sm text-body-sm text-on-surface-variant">
											<div class="tabular-mono flex flex-wrap items-center gap-gutter-lg text-mono-sm">
												{#if isWholeBillGst}
													<span>Line Amount: ₹{formatMinorUnits(item.product.unitPriceMinor * item.quantity)}</span>
													<span>
														{taxSettings.pricingMode === 'inclusive'
															? `GST (${formatTaxRate(getDefaultSlabRateBps(taxSettings))}) included in Whole Bill total`
															: `GST (${formatTaxRate(getDefaultSlabRateBps(taxSettings))}) applied once on Whole Bill subtotal`}
													</span>
												{:else}
													<span>Taxable: ₹{formatMinorUnits(bd.taxableMinor)}</span>
													{#if taxMode === 'intra-state'}
														<span>SGST: +₹{formatMinorUnits(bd.sgstMinor)}</span>
														<span>CGST: +₹{formatMinorUnits(bd.cgstMinor)}</span>
													{:else if taxMode === 'inter-state'}
														<span>IGST: +₹{formatMinorUnits(bd.igstMinor)}</span>
													{:else}
														<span>Non-GST Bill (₹0.00 tax)</span>
													{/if}
												{/if}
											</div>
										</td>
									</tr>
								{/if}
							{/each}
						{/if}
					</tbody>
				</table>
			</div>
		</section>

		<!-- Saved Estimation Bills (Quotations — never deduct stock) -->
		<section class="overflow-hidden rounded-card border border-outline-variant bg-surface">
			<div class="flex flex-wrap items-center justify-between gap-gutter-sm border-b border-outline-variant px-gutter-lg py-gutter-md">
				<div class="flex items-center gap-gutter-sm">
					<FileSpreadsheet class="size-4 text-primary" aria-hidden="true" />
					<h2 class="font-heading text-headline-md font-semibold text-on-surface">
						Saved Estimation Bills ({estimations.length})
					</h2>
				</div>
				<span class="text-body-sm text-on-surface-variant">
					Quotations never deduct inventory. Convert any estimate to a Tax Invoice in one click.
				</span>
			</div>
			<div
				class="max-h-72 overflow-x-auto overflow-y-auto"
				onscroll={(e) =>
					handleInfiniteScroll(e, estVisibleCount, estimations.length, 20, (n) => (estVisibleCount = n))}
			>
				<table class="w-full border-collapse text-left">
					<thead class="sticky top-0 z-10 border-b border-outline-variant bg-surface-container-low">
						<tr>
							<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">Estimate #</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">{tr('billing.customer')}</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">Items</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">{tr('common.total')}</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">{tr('common.action')}</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-outline-variant">
						{#if estimations.length === 0}
							<tr>
								<td colspan={5} class="px-gutter-lg py-gutter-lg text-center text-body-sm text-on-surface-variant">
									No estimation bills yet. Switch to <strong>Estimation Bill</strong> above to create a customer quote without deducting stock.
								</td>
							</tr>
						{:else}
							{#each visibleEstimations as est (est.id)}
								<tr class="hover:bg-surface-container-low">
									<td class="px-gutter-md py-gutter-sm">
										<div class="tabular-mono text-mono-sm font-semibold text-on-surface">{est.estimateNumber}</div>
										<div class="tabular-mono text-mono-sm text-on-surface-variant">{formatInvoiceDate(est.createdAt)}</div>
									</td>
									<td class="px-gutter-md py-gutter-sm">
										<div class="text-body-md font-medium text-on-surface">{est.customerName}</div>
										{#if est.customerPhone}
											<div class="tabular-mono text-mono-sm text-on-surface-variant">{est.customerPhone}</div>
										{/if}
									</td>
									<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-sm text-on-surface-variant">
										{est.lines.length}
									</td>
									<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-md font-semibold text-on-surface">
										₹{formatMinorUnits(est.grandTotalMinor)}
									</td>
									<td class="px-gutter-md py-gutter-sm text-right">
										<div class="inline-flex flex-wrap items-center justify-end gap-1.5">
											<Button
												type="button"
												size="sm"
												variant="outline"
												class="rounded-sm"
												onclick={() => openEstimationDocument(est)}
											>
												<Printer class="size-4" /> Print / PDF / E-Bill
											</Button>
											<Button
												type="button"
												size="sm"
												variant="outline"
												class="rounded-sm"
												onclick={() => handleConvertEstimationToInvoice(est)}
											>
												<ArrowRightLeft class="size-4" /> Convert to Invoice
											</Button>
											<Button
												type="button"
												size="sm"
												variant="outline"
												aria-label={`Delete ${est.estimateNumber}`}
												class="rounded-sm text-error hover:bg-error-container hover:text-error"
												onclick={() => handleDeleteEstimation(est.id)}
											>
												<Trash2 class="size-4" />
											</Button>
										</div>
									</td>
								</tr>
							{/each}
						{/if}
					</tbody>
				</table>
			</div>
			{#if visibleEstimations.length < estimations.length}
				<div class="tabular-mono border-t border-outline-variant bg-surface-container-low px-gutter-md py-1.5 text-center text-mono-sm text-on-surface-variant">
					Showing {visibleEstimations.length} of {estimations.length} estimations · Scroll for more
				</div>
			{/if}
		</section>

		<!-- Recent Invoices (Append-Only Immutable History · Capped-Height Infinite Scroll · Use as New Bill #60) -->
		<section class="overflow-hidden rounded-card border border-outline-variant bg-surface">
			<div class="flex flex-wrap items-center justify-between gap-gutter-sm border-b border-outline-variant px-gutter-lg py-gutter-md">
				<h2 class="font-heading text-headline-md font-semibold text-on-surface">
					{tr('billing.recentInvoices')} ({invoices.length})
				</h2>
				<span class="text-body-sm text-on-surface-variant">
					Past bills are immutable for audit &amp; PII safety — use <strong>Use as New Bill</strong> or <strong>Reverse</strong>.
				</span>
			</div>
			<div
				class="max-h-80 overflow-x-auto overflow-y-auto"
				onscroll={(e) =>
					handleInfiniteScroll(e, invVisibleCount, invoices.length, 20, (n) => (invVisibleCount = n))}
			>
				<table class="w-full border-collapse text-left">
					<thead class="sticky top-0 z-10 border-b border-outline-variant bg-surface-container-low">
						<tr>
							<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">{tr('billing.customer')}</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-label-sm font-semibold text-on-surface-variant uppercase">{tr('common.status')}</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">{tr('common.total')}</th>
							<th scope="col" class="px-gutter-md py-gutter-sm text-right text-label-sm font-semibold text-on-surface-variant uppercase">{tr('common.action')}</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-outline-variant">
						{#if invoices.length === 0}
							<tr>
								<td colspan={4} class="px-gutter-lg py-gutter-lg text-center text-body-sm text-on-surface-variant">
									{tr('billing.noInvoicesPosted')}
								</td>
							</tr>
						{:else}
							{#each visibleInvoices as inv (inv.id)}
								<tr class="hover:bg-surface-container-low">
									<td class="px-gutter-md py-gutter-sm">
										<div class="text-body-md font-medium text-on-surface">{inv.partyName}</div>
										<div class="tabular-mono text-mono-sm text-on-surface-variant">
											{formatInvoiceNumber(inv)} · {formatInvoiceDate(inv.createdAt)}
										</div>
									</td>
									<td class="px-gutter-md py-gutter-sm">
										{#if reversedInvoiceIds.has(inv.id)}
											<Badge class="bg-warning-container text-on-warning-container">{tr('dashboard.reversed')}</Badge>
										{:else if inv.reversalOfId}
											<Badge class="bg-error-container text-on-error-container">{tr('dashboard.reversalEntry')}</Badge>
										{:else}
											<Badge class="bg-success-container text-on-success-container">{inv.status}</Badge>
										{/if}
									</td>
									<td class="tabular-mono px-gutter-md py-gutter-sm text-right text-mono-md font-semibold text-on-surface">
										₹{formatMinorUnits(inv.grandTotalMinor)}
									</td>
									<td class="px-gutter-md py-gutter-sm text-right">
										<div class="inline-flex flex-wrap items-center justify-end gap-1.5">
											<Button
												type="button"
												size="sm"
												variant="outline"
												class="rounded-sm"
												onclick={() => handleUseAsNewBill(inv)}
											>
												<CopyPlus class="size-4" /> Use as New Bill
											</Button>
											<Button
												type="button"
												size="sm"
												variant="outline"
												class="rounded-sm"
												onclick={() => openInvoiceDocument(inv)}
											>
												<Printer class="size-4" /> Print / PDF / E-Bill
											</Button>
											{#if inv.status === 'posted' && !inv.reversalOfId && !reversedInvoiceIds.has(inv.id)}
												<Button
													type="button"
													size="sm"
													variant="outline"
													class="rounded-sm"
													disabled={reversingId === inv.id}
													onclick={() => handleReverse(inv.id)}
												>
													<RotateCcw class="size-4" /> {reversingId === inv.id ? tr('billing.reversing') : tr('billing.reverse')}
												</Button>
											{/if}
										</div>
									</td>
								</tr>
							{/each}
						{/if}
					</tbody>
				</table>
			</div>
			{#if visibleInvoices.length < invoices.length}
				<div class="tabular-mono border-t border-outline-variant bg-surface-container-low px-gutter-md py-1.5 text-center text-mono-sm text-on-surface-variant">
					Showing {visibleInvoices.length} of {invoices.length} invoices · Scroll for more
				</div>
			{/if}
		</section>
	</div>

	<!-- Stitch Sticky Bottom Totals Footer -->
	{#snippet footer()}
		<div class="flex flex-wrap items-center justify-between gap-gutter-md" aria-label="Live invoice totals">
			<div class="flex flex-wrap items-center gap-gutter-xl">
				<div>
					<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">{tr('common.subtotal')}</span>
					<span class="tabular-mono text-mono-md text-on-surface">₹{formatMinorUnits(totals.taxable)}</span>
				</div>
				{#if taxMode === 'intra-state'}
					<div>
						<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">SGST + CGST</span>
						<span class="tabular-mono text-mono-md text-on-surface">
							₹{formatMinorUnits(totals.sgst + totals.cgst)}
						</span>
					</div>
				{:else if taxMode === 'inter-state'}
					<div>
						<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">IGST</span>
						<span class="tabular-mono text-mono-md text-on-surface">₹{formatMinorUnits(totals.igst)}</span>
					</div>
				{:else}
					<div>
						<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">{tr('common.tax')}</span>
						<span class="tabular-mono text-mono-md text-on-surface-variant">{tr('billing.nonGst')}</span>
					</div>
				{/if}
				<div>
					<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">{tr('common.total')}</span>
					<span class="tabular-mono text-mono-lg font-semibold text-on-surface">
						₹{formatMinorUnits(totals.total)}
					</span>
				</div>
			</div>
			<div class="flex items-center gap-gutter-sm">
				<Button
					type="button"
					variant="outline"
					class="min-h-10 rounded-sm bg-surface"
					disabled={submitting || loading}
					onclick={handleHoldBill}
				>
					<Pause class="size-4" />
					<span>{tr('billing.holdBill')}</span>
					<kbd class="tabular-mono ml-1 rounded-sm border border-outline-variant bg-surface-container px-1.5 py-0.5 text-mono-sm text-on-surface-variant">F4</kbd>
				</Button>
				<Button
					type="button"
					class="min-h-10 rounded-sm px-gutter-lg"
					disabled={submitting || loading}
					onclick={handlePrimarySave}
				>
					<span>
						{#if isEstimationMode}
							Save Estimation
						{:else}
							{submitting ? tr('billing.saving') : tr('billing.saveInvoice')}
						{/if}
					</span>
					<kbd class="tabular-mono ml-1 rounded-sm bg-primary-container px-1.5 py-0.5 text-mono-sm text-on-primary-container">F9</kbd>
				</Button>
			</div>
		</div>
	{/snippet}

	<!-- Stitch Reversible Undo Toast -->
	{#if undoRemoved}
		<div
			role="status"
			aria-live="polite"
			class="fixed bottom-20 left-1/2 z-50 flex -translate-x-1/2 items-center gap-gutter-md rounded-card bg-inverse-surface px-gutter-md py-gutter-sm text-body-sm text-inverse-on-surface shadow-sm"
		>
			<span>{undoRemoved.line.product.name}</span>
			<button
				type="button"
				onclick={undoRemove}
				class="cursor-pointer text-label-lg font-semibold text-primary-tint hover:underline"
			>
				{tr('billing.undo')}
			</button>
		</div>
	{/if}

	<InvoiceDocumentDialog
		bind:open={docDialogOpen}
		invoice={activeDocInvoice}
		{taxSettings}
		customerContact={activeDocContact}
		documentKind={activeDocKind}
		validDays={activeDocValidDays}
	/>
</AppShell>
