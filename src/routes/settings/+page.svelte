<script lang="ts">
	import { onMount } from 'svelte';
	import Bell from '@lucide/svelte/icons/bell';
	import CheckCircle2 from '@lucide/svelte/icons/check-circle-2';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Database from '@lucide/svelte/icons/database';
	import FileSpreadsheet from '@lucide/svelte/icons/file-spreadsheet';
	import HardDriveDownload from '@lucide/svelte/icons/hard-drive-download';
	import Keyboard from '@lucide/svelte/icons/keyboard';
	import Mail from '@lucide/svelte/icons/mail';
	import Percent from '@lucide/svelte/icons/percent';
	import Pin from '@lucide/svelte/icons/pin';
	import Plus from '@lucide/svelte/icons/plus';
	import Printer from '@lucide/svelte/icons/printer';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Save from '@lucide/svelte/icons/save';
	import Search from '@lucide/svelte/icons/search';
	import Send from '@lucide/svelte/icons/send';
	import ShieldCheck from '@lucide/svelte/icons/shield-check';
	import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import Upload from '@lucide/svelte/icons/upload';
	import WandSparkles from '@lucide/svelte/icons/wand-sparkles';
	import Wrench from '@lucide/svelte/icons/wrench';
	import AppShell from '$lib/components/app-shell.svelte';
	import PaginationBar from '$lib/components/pagination-bar.svelte';
	import { paginateItems } from '$lib/components/pagination';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import type { AuthStatus, AuthUser, IssuedOtp, NotificationSettings, Product, TaxSettings, UserRole } from '$lib/domain';
	import { tryAsync } from '$lib/errors';
	import { createUser, getAuthStatus, issueOtpForUser, listUsers } from '$lib/features/auth';
	import {
		buildFullExcelFallbackWorkbook,
		createSqliteBackup,
		getSqliteHealthReport,
		loadEmergencyOfflineBills,
		loadOfflineFallbackSnapshot,
		optimizeSqliteDb,
		saveOfflineFallbackSnapshot,
		writeExcelFallbackFile,
		type SqliteHealthReport
	} from '$lib/features/backup';
	import {
		CHEAT_SHEET_SHORTCUT_OPTIONS,
		PAPER_FORMAT_OPTIONS,
		autoAssignUniqueCheatCodes,
		buildEscPosReceiptBytes,
		buildTestPrintInvoice,
		defaultCheatSheetConfig,
		defaultPrinterPreferences,
		downloadBlobFile,
		listInvoices,
		listSystemPrinters,
		loadCheatSheetConfig,
		loadPrinterPreferences,
		printInvoiceDocument,
		printRawReceipt,
		saveCheatSheetConfig,
		savePrinterPreferences,
		setProductCheatEntry,
		type CheatSheetConfig,
		type CheatSheetShortcutKey,
		type PrintPaperFormat,
		type PrinterPreferences,
		type SystemPrinter
	} from '$lib/features/billing';
	import {
		formatMinorUnits,
		formatTaxRate,
		listAllStockMovements,
		listProducts
	} from '$lib/features/inventory';
	import { listAllLedgerEntries, listPartyBalances } from '$lib/features/parties';
	import { t } from '$lib/i18n';
	import { loadPageState, savePageState } from '$lib/state/persist';
	import {
		APP_VERSION,
		GITHUB_RELEASES_PAGE,
		initialUpdateState,
		type UpdateState
	} from '$lib/features/updater';
	import {
		ALLOWED_BRAND_ASPECT_RATIOS,
		ALLOWED_LOCAL_AI_MODELS,
		INDIAN_STATES,
		applyGeneralPreferences,
		assessLocalAiCompatibility,
		calculateGstBreakdown,
		checkLocalAiEnvironment,
		defaultGeneralPreferences,
		defaultNotificationSettings,
		defaultTaxSettings,
		getNotificationSettings,
		getTaxSettings,
		isAllowedLocalAiModel,
		isSafeBrandLogoDataUrl,
		loadGeneralPreferences,
		pullLocalAiModel,
		sanitizeBrandImageFile,
		saveGeneralPreferences,
		saveNotificationSettings,
		saveTaxSettings,
		validateFormulaExpression,
		type AppFontPreset,
		type AppFontScale,
		type AppLanguage,
		type GeneralPreferences,
		type LocalAiEnvironment
	} from '$lib/features/settings';

	type SettingsTab = 'general' | 'cheatsheet' | 'tax' | 'printer' | 'alerts' | 'technical';

	let activeTab = $state<SettingsTab>('general');
	let general = $state<GeneralPreferences>(defaultGeneralPreferences());
	let cheatSheet = $state<CheatSheetConfig>(defaultCheatSheetConfig());
	let cheatProducts = $state<Product[]>([]);
	let cheatQuery = $state('');
	let cheatFilter = $state<'all' | 'mapped' | 'unmapped' | 'pinned'>('all');
	let cheatPage = $state(1);
	let cheatPageSize = $state(15);
	let cheatError = $state('');
	let cheatSuccess = $state('');
	let usersPage = $state(1);
	let usersPageSize = $state(10);
	let logoUploading = $state(false);
	let logoError = $state('');
	let logoSuccess = $state('');
	let logoFileInput = $state<HTMLInputElement | null>(null);
	let printerPrefs = $state<PrinterPreferences>(defaultPrinterPreferences());
	let systemPrinters = $state<SystemPrinter[]>([]);
	let detectingPrinters = $state(false);
	let printerTestStatus = $state('');
	let sqliteHealth = $state<SqliteHealthReport | null>(null);
	let sqliteActionBusy = $state(false);
	let sqliteStatusMsg = $state('');
	let sqliteStatusErr = $state('');
	let emergencyBillCount = $state(0);
	let settings = $state<TaxSettings>(defaultTaxSettings());
	let notifications = $state<NotificationSettings>(defaultNotificationSettings());
	let webPushPermission = $state<'granted' | 'denied' | 'default' | 'unsupported'>('unsupported');

	let loading = $state(true);
	let saving = $state(false);
	let saveMessage = $state('');
	let saveError = $state('');
	let offlineNotice = $state(false);
	let showAdvanced = $state(false);
	let stateHydrated = $state(false);

	let aiEnv = $state<LocalAiEnvironment | null>(null);
	let aiChecking = $state(false);
	let aiPulling = $state(false);
	let aiStatusMessage = $state('');
	let aiStatusError = $state('');
	let updateState = $state<UpdateState>(initialUpdateState());

	let authStatus = $state<AuthStatus | null>(null);
	let authUsers = $state<AuthUser[]>([]);
	let newUserName = $state('');
	let newUserMobile = $state('');
	let newUserRole = $state<UserRole>('cashier');
	let userActionPending = $state(false);
	let userError = $state('');
	let issuedOtp = $state<IssuedOtp | null>(null);

	// Simple add-rate form
	let newSlabName = $state('');
	let newSlabRate = $state('');
	let slabError = $state('');

	// Live preview state
	let samplePriceStr = $state('1000');
	let previewSlabId = $state('general-18');
	let previewInterstate = $state(false);

	let sgstPercentInput = $derived(String(settings.sgstShareBps / 100));
	let cgstPercentInput = $derived(String(settings.cgstShareBps / 100));

	let formulasValid = $derived(
		validateFormulaExpression(settings.sgstFormula) &&
			validateFormulaExpression(settings.cgstFormula) &&
			validateFormulaExpression(settings.igstFormula)
	);

	let activePreviewSlab = $derived(
		settings.slabs.find((s) => s.id === previewSlabId) ??
			settings.slabs.find((s) => s.isDefault) ??
			settings.slabs[0]
	);

	let previewMinor = $derived.by(() => {
		const trimmed = samplePriceStr.trim();
		if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) return 0;
		const [w, f = ''] = trimmed.split('.');
		return Number(w) * 100 + Number(f.padEnd(2, '0'));
	});

	let previewBreakdown = $derived(
		calculateGstBreakdown(
			previewMinor,
			activePreviewSlab ? activePreviewSlab.totalRateBps : 0,
			previewInterstate,
			settings
		)
	);

	let filteredCheatProducts = $derived.by(() => {
		const q = cheatQuery.trim().toLowerCase();
		return cheatProducts.filter((p) => {
			const entry = cheatSheet.entries[p.id];
			if (cheatFilter === 'mapped' && !entry) return false;
			if (cheatFilter === 'unmapped' && entry) return false;
			if (cheatFilter === 'pinned' && !entry?.pinned) return false;
			if (!q) return true;
			return (
				p.name.toLowerCase().includes(q) ||
				p.sku.toLowerCase().includes(q) ||
				(entry?.code.toLowerCase().includes(q) ?? false)
			);
		});
	});
	let cheatPageSlice = $derived(paginateItems(filteredCheatProducts, cheatPage, cheatPageSize));
	let usersPageSlice = $derived(paginateItems(authUsers, usersPage, usersPageSize));

	$effect(() => {
		if (!stateHydrated) return;
		savePageState('settings', {
			activeTab,
			showAdvanced,
			samplePriceStr,
			previewSlabId,
			previewInterstate
		});
	});

	onMount(() => {
		const savedUi = loadPageState<{
			activeTab: SettingsTab;
			showAdvanced: boolean;
			samplePriceStr: string;
			previewSlabId: string;
			previewInterstate: boolean;
		}>('settings', {
			activeTab: 'general',
			showAdvanced: false,
			samplePriceStr: '1000',
			previewSlabId: 'general-18',
			previewInterstate: false
		});
		showAdvanced = savedUi.showAdvanced;
		samplePriceStr = savedUi.samplePriceStr;
		previewSlabId = savedUi.previewSlabId;
		previewInterstate = savedUi.previewInterstate;

		general = loadGeneralPreferences();
		cheatSheet = loadCheatSheetConfig();
		printerPrefs = loadPrinterPreferences();
		emergencyBillCount = loadEmergencyOfflineBills().length;
		applyGeneralPreferences(general);
		if (typeof window !== 'undefined' && 'Notification' in window) {
			webPushPermission = Notification.permission;
		}
		const syncTabFromHash = () => {
			const h = window.location.hash.replace('#', '');
			if (
				h === 'tax' ||
				h === 'alerts' ||
				h === 'general' ||
				h === 'printer' ||
				h === 'technical' ||
				h === 'cheatsheet'
			) {
				activeTab = h;
			} else {
				activeTab = savedUi.activeTab;
			}
		};
		syncTabFromHash();
		stateHydrated = true;
		const onAuthChanged = () => {
			authUsers = [];
			issuedOtp = null;
			userError = '';
			void load();
		};
		const onUpdateState = (e: Event) => {
			const detail = (e as CustomEvent<UpdateState>).detail;
			if (detail) updateState = detail;
		};
		window.addEventListener('hashchange', syncTabFromHash);
		window.addEventListener('desktop-billing:auth-changed', onAuthChanged);
		window.addEventListener('desktop-billing:update-state', onUpdateState);
		void load();
		return () => {
			window.removeEventListener('hashchange', syncTabFromHash);
			window.removeEventListener('desktop-billing:auth-changed', onAuthChanged);
			window.removeEventListener('desktop-billing:update-state', onUpdateState);
		};
	});

	async function load() {
		loading = true;
		offlineNotice = false;
		const [taxRes, notifRes, authRes, healthRes, prodRes] = await Promise.all([
			getTaxSettings(),
			getNotificationSettings(),
			getAuthStatus(),
			getSqliteHealthReport(),
			listProducts()
		]);
		loading = false;
		if (prodRes.ok) {
			cheatProducts = prodRes.data;
		}
		if (healthRes.ok) {
			sqliteHealth = healthRes.data;
		}
		if (authRes.ok) {
			authStatus = authRes.data;
			if (
				authRes.data.session &&
				!authRes.data.session.safeMode &&
				(authRes.data.session.role === 'superadmin' || authRes.data.session.role === 'admin')
			) {
				const uRes = await listUsers();
				authUsers = uRes.ok ? uRes.data : [];
			} else {
				authUsers = [];
				issuedOtp = null;
			}
		}
		if (!taxRes.ok || !notifRes.ok) {
			offlineNotice = true;
			return;
		}
		settings = taxRes.data;
		const dbCompany = taxRes.data.companyName.trim();
		const localCompany = general.businessName.trim();
		if (dbCompany && (dbCompany !== 'My Business' || !localCompany || localCompany === 'SVP')) {
			general = { ...general, businessName: dbCompany };
			saveGeneralPreferences(general);
		} else if (localCompany && localCompany !== 'SVP' && dbCompany === 'My Business') {
			settings.companyName = localCompany;
		}
		notifications = notifRes.data;
		const def = settings.slabs.find((s) => s.isDefault) ?? settings.slabs[0];
		if (def) previewSlabId = def.id;
	}

	function updateGeneral<K extends keyof GeneralPreferences>(key: K, value: GeneralPreferences[K]) {
		general = { ...general, [key]: value };
		saveGeneralPreferences(general);
		saveMessage = 'Display preferences applied.';
		saveError = '';
	}

	async function handleBrandLogoUpload(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file || logoUploading) return;
		logoUploading = true;
		logoError = '';
		logoSuccess = '';
		const res = await sanitizeBrandImageFile(file);
		logoUploading = false;
		if (!res.ok) {
			logoError = res.error;
			return;
		}
		general = {
			...general,
			brandLogoDataUrl: res.data.dataUrl,
			brandLogoMeta: res.data.meta
		};
		saveGeneralPreferences(general);
		logoSuccess = `Brand logo verified & sanitized (${res.data.meta.aspectLabel} · ${res.data.meta.width}×${res.data.meta.height}px · EXIF/chunks & stego scrubbed).`;
	}

	function resetBrandLogo() {
		logoError = '';
		general = { ...general, brandLogoDataUrl: '', brandLogoMeta: null };
		saveGeneralPreferences(general);
		logoSuccess = 'Restored default SVP brand logo.';
	}

	function updateCheatSheetShortcut(key: CheatSheetShortcutKey) {
		cheatSheet = { ...cheatSheet, shortcutKey: key };
		saveCheatSheetConfig(cheatSheet);
		cheatError = '';
		cheatSuccess = `Billing Cheat Sheet shortcut updated to ${key}.`;
	}

	function toggleCheatSheetBar() {
		cheatSheet = { ...cheatSheet, showBarInBilling: !cheatSheet.showBarInBilling };
		saveCheatSheetConfig(cheatSheet);
		cheatError = '';
		cheatSuccess = cheatSheet.showBarInBilling
			? 'Cheat Sheet shortcut button enabled in Billing.'
			: 'Cheat Sheet shortcut button hidden in Billing.';
	}

	function handleSaveProductCheat(productId: string, code: string, quickQty: number, pinned: boolean) {
		cheatError = '';
		cheatSuccess = '';
		const res = setProductCheatEntry(cheatSheet, cheatProducts, productId, code, quickQty, pinned);
		if (!res.ok) {
			cheatError = res.error;
			return;
		}
		cheatSheet = res.config;
		saveCheatSheetConfig(cheatSheet);
		cheatSuccess = code.trim()
			? `Saved unique code "${res.config.entries[productId]?.code ?? ''}".`
			: 'Removed cheat code for product.';
	}

	function handleAutoAssignCheatCodes() {
		cheatError = '';
		const res = autoAssignUniqueCheatCodes(cheatSheet, cheatProducts);
		cheatSheet = res.config;
		saveCheatSheetConfig(cheatSheet);
		cheatSuccess =
			res.assignedCount > 0
				? `Auto-assigned ${res.assignedCount} unique cheat code(s). Existing codes were preserved.`
				: 'All products already have unique cheat codes assigned.';
	}

	function updatePrinter<K extends keyof PrinterPreferences>(key: K, value: PrinterPreferences[K]) {
		printerPrefs = { ...printerPrefs, [key]: value };
		savePrinterPreferences(printerPrefs);
		saveMessage = 'Printer settings saved.';
		saveError = '';
	}

	async function detectPrinters() {
		if (detectingPrinters) return;
		detectingPrinters = true;
		printerTestStatus = '';
		const res = await listSystemPrinters();
		detectingPrinters = false;
		if (!res.ok) {
			printerTestStatus = 'Printer discovery requires the desktop application (Windows or Linux CUPS).';
			return;
		}
		systemPrinters = res.data;
		if (res.data.length === 0) {
			printerTestStatus = 'No OS printers detected. Connect a USB/Wi-Fi printer or use the system print dialog.';
		} else {
			printerTestStatus = `Detected ${res.data.length} printer(s) on this system.`;
			if (!printerPrefs.printerName) {
				const def = res.data.find((p) => p.isDefault);
				if (def) updatePrinter('printerName', def.name);
			}
		}
	}

	async function runPrinterTestPrint() {
		printerTestStatus = '';
		const sample = buildTestPrintInvoice();
		const ctx = {
			invoice: sample,
			taxSettings: settings,
			customerContact: '9876543210',
			documentKind: 'invoice' as const,
			footerNote: printerPrefs.footerNote
		};
		if (
			printerPrefs.directThermalPrint &&
			printerPrefs.printerName &&
			(printerPrefs.paperFormat === 'thermal80' || printerPrefs.paperFormat === 'thermal58')
		) {
			const escPos = buildEscPosReceiptBytes(ctx, printerPrefs.paperFormat, printerPrefs.cutPaper);
			const res = await printRawReceipt(printerPrefs.printerName, escPos, 1);
			printerTestStatus = res.ok ? `Direct test print sent: ${res.data}` : res.error.message;
			return;
		}
		const ok = printInvoiceDocument(ctx, printerPrefs.paperFormat);
		printerTestStatus = ok
			? `Opened test print dialog (${printerPrefs.paperFormat.toUpperCase()}).`
			: 'Print dialog unavailable in this environment.';
	}

	async function refreshSqliteHealth() {
		if (sqliteActionBusy) return;
		sqliteActionBusy = true;
		sqliteStatusMsg = '';
		sqliteStatusErr = '';
		const res = await getSqliteHealthReport();
		sqliteActionBusy = false;
		if (!res.ok) {
			sqliteStatusErr =
				'SQLite diagnostics unavailable — use "Export Neat Excel Fallback (.xlsx)" below for offline recovery.';
			return;
		}
		sqliteHealth = res.data;
		sqliteStatusMsg = res.data.integrityOk
			? `SQLite integrity verified (${res.data.journalMode.toUpperCase()} mode · ${res.data.invoiceCount} invoices).`
			: `SQLite integrity warning: ${res.data.integrityDetail}. Export Excel fallback immediately!`;
	}

	async function handleCreateSqliteBackup() {
		if (sqliteActionBusy) return;
		sqliteActionBusy = true;
		sqliteStatusMsg = '';
		sqliteStatusErr = '';
		const res = await createSqliteBackup();
		sqliteActionBusy = false;
		if (!res.ok) {
			sqliteStatusErr = `${res.error.message} — Export Neat Excel Fallback (.xlsx) instead.`;
			return;
		}
		sqliteStatusMsg = `Online SQLite backup saved (${Math.max(1, Math.round(res.data.sizeBytes / 1024))} KB · ${res.data.keptBackups} rolling backups kept): ${res.data.backupPath}`;
		const h = await getSqliteHealthReport();
		if (h.ok) sqliteHealth = h.data;
	}

	async function handleOptimizeSqlite() {
		if (sqliteActionBusy) return;
		sqliteActionBusy = true;
		sqliteStatusMsg = '';
		sqliteStatusErr = '';
		const res = await optimizeSqliteDb();
		sqliteActionBusy = false;
		if (!res.ok) {
			sqliteStatusErr = res.error.message;
			return;
		}
		sqliteStatusMsg = res.data;
	}

	async function handleExportExcelFallback() {
		if (sqliteActionBusy) return;
		sqliteActionBusy = true;
		sqliteStatusMsg = '';
		sqliteStatusErr = '';

		const [prodRes, invRes, balRes, movRes, ledRes] = await Promise.all([
			listProducts(),
			listInvoices(),
			listPartyBalances(),
			listAllStockMovements(),
			listAllLedgerEntries()
		]);

		let snapshot = loadOfflineFallbackSnapshot();
		let sourceLabel = 'cached offline recovery snapshot';
		if (prodRes.ok && invRes.ok) {
			snapshot = {
				capturedAt: new Date().toISOString(),
				companyName: settings.companyName.trim() || general.businessName || 'SVP',
				products: prodRes.data,
				invoices: invRes.data,
				partyBalances: balRes.ok ? balRes.data : [],
				stockMovements: movRes.ok ? movRes.data : [],
				ledgerEntries: ledRes.ok ? ledRes.data : []
			};
			saveOfflineFallbackSnapshot(snapshot);
			sourceLabel = 'live SQLite database';
		} else if (!snapshot) {
			snapshot = {
				capturedAt: new Date().toISOString(),
				companyName: settings.companyName.trim() || general.businessName || 'SVP',
				products: [],
				invoices: [],
				partyBalances: [],
				stockMovements: [],
				ledgerEntries: []
			};
			sourceLabel = 'emergency offline queue';
		}

		const emergency = loadEmergencyOfflineBills();
		emergencyBillCount = emergency.length;
		const xlsxBytes = buildFullExcelFallbackWorkbook(snapshot, emergency);
		const stamp = new Date().toISOString().slice(0, 10);
		const filename = `svp-offline-fallback-${stamp}.xlsx`;

		const diskRes = await writeExcelFallbackFile(filename, xlsxBytes);
		downloadBlobFile(
			xlsxBytes,
			filename,
			'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
		);
		sqliteActionBusy = false;
		sqliteStatusMsg = diskRes.ok
			? `Neat Excel fallback (${sourceLabel}) downloaded AND saved locally at ${diskRes.data}.`
			: `Neat Excel fallback (${sourceLabel}) downloaded as ${filename}.`;
	}

	function toggleLocalAi(nextEnabled: boolean) {
		general = {
			...general,
			aiEnabled: nextEnabled,
			aiInstallChoice: nextEnabled ? 'enabled' : 'disabled'
		};
		saveGeneralPreferences(general);
		aiStatusError = '';
		aiStatusMessage = nextEnabled
			? 'Local AI Assistant enabled. Run Check System & Ollama below to verify your multitasking-safe model.'
			: 'Local AI Assistant disabled. Floating agent is hidden to keep RAM usage minimal.';
		if (nextEnabled && !aiEnv) {
			void inspectLocalAi();
		}
	}

	async function inspectLocalAi() {
		if (aiChecking) return;
		aiChecking = true;
		aiStatusError = '';
		aiStatusMessage = '';
		const res = await checkLocalAiEnvironment();
		aiChecking = false;
		if (!res.ok) {
			aiStatusError =
				'System hardware & Ollama check is available in the desktop app (or run scripts/install-ai-setup.sh / .ps1).';
			return;
		}
		aiEnv = res.data;
		if (general.aiInstallChoice === 'unset' && res.data.installerChoice) {
			const hydratedEnabled = Boolean(res.data.installerEnabled);
			general = {
				...general,
				aiEnabled: hydratedEnabled,
				aiInstallChoice: res.data.installerChoice === 'enabled' ? 'enabled' : 'disabled',
				aiModel: res.data.installerModel || res.data.recommendedModel || general.aiModel
			};
			saveGeneralPreferences(general);
		} else if (res.data.recommendedModel && !general.aiModel) {
			general = { ...general, aiModel: res.data.recommendedModel };
			saveGeneralPreferences(general);
		}
	}

	function selectLocalAiModel(model: string) {
		general = { ...general, aiModel: model };
		saveGeneralPreferences(general);
		aiStatusError = '';
		aiStatusMessage = `Selected local model: ${model}.`;
	}

	async function handleAddUser(event: SubmitEvent) {
		event.preventDefault();
		if (userActionPending) return;
		userError = '';
		userActionPending = true;
		const res = await createUser({
			name: newUserName,
			mobile: newUserMobile,
			role: newUserRole
		});
		userActionPending = false;
		if (!res.ok) {
			userError = res.error.message;
			return;
		}
		authUsers = [...authUsers, res.data];
		newUserName = '';
		newUserMobile = '';
		newUserRole = 'cashier';
	}

	async function handleGenerateOtp(mobile: string) {
		if (userActionPending) return;
		userError = '';
		issuedOtp = null;
		userActionPending = true;
		const res = await issueOtpForUser(mobile);
		userActionPending = false;
		if (!res.ok) {
			userError = res.error.message;
			return;
		}
		issuedOtp = res.data;
	}

	async function downloadRecommendedModel() {
		const target = general.aiModel || aiEnv?.recommendedModel || '';
		if (!isAllowedLocalAiModel(target) || aiPulling) return;
		aiPulling = true;
		aiStatusError = '';
		aiStatusMessage = `Downloading ${target} via Ollama…`;
		const res = await pullLocalAiModel(target);
		aiPulling = false;
		if (!res.ok) {
			aiStatusError = res.error.message;
			aiStatusMessage = '';
			return;
		}
		aiStatusMessage = res.data;
		await inspectLocalAi();
	}

	async function requestWebPushPermission() {
		if (
			typeof window === 'undefined' ||
			!('Notification' in window) ||
			typeof Notification.requestPermission !== 'function'
		) {
			webPushPermission = 'unsupported';
			return;
		}
		const res = await tryAsync(() => Notification.requestPermission());
		if (res.ok) webPushPermission = res.data;
	}

	function setEqualSplit() {
		settings.splitMode = 'equal';
		settings.sgstShareBps = 5_000;
		settings.cgstShareBps = 5_000;
		settings.slabs = settings.slabs.map((slab) => {
			const sgst = Math.floor(slab.totalRateBps / 2);
			return { ...slab, sgstRateBps: sgst, cgstRateBps: slab.totalRateBps - sgst };
		});
	}

	function updateCustomSgstShare(raw: string) {
		const cleaned = raw.trim();
		if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return;
		const [w, f = ''] = cleaned.split('.');
		const bps = Number(w) * 100 + Number(f.padEnd(2, '0'));
		if (!Number.isSafeInteger(bps) || bps < 0 || bps > 10_000) return;
		settings.sgstShareBps = bps;
		settings.cgstShareBps = 10_000 - bps;
		settings.slabs = settings.slabs.map((slab) => {
			const sgst = Math.floor((slab.totalRateBps * bps + 5_000) / 10_000);
			return { ...slab, sgstRateBps: sgst, cgstRateBps: slab.totalRateBps - sgst };
		});
	}

	function setDefaultSlab(id: string) {
		settings.slabs = settings.slabs.map((s) => ({ ...s, isDefault: s.id === id }));
		previewSlabId = id;
	}

	function addSlab() {
		slabError = '';
		const name = newSlabName.trim();
		const rateRaw = newSlabRate.trim();
		if (!name) {
			slabError = 'Enter a rate name (e.g., Special 15%)';
			return;
		}
		if (!/^\d+(?:\.\d{1,2})?$/.test(rateRaw)) {
			slabError = 'Enter a GST % between 0 and 100';
			return;
		}
		const [w, f = ''] = rateRaw.split('.');
		const totalRateBps = Number(w) * 100 + Number(f.padEnd(2, '0'));
		if (totalRateBps > 10_000) {
			slabError = 'GST rate cannot exceed 100%';
			return;
		}
		const sgstRateBps =
			settings.splitMode === 'equal'
				? Math.floor(totalRateBps / 2)
				: Math.floor((totalRateBps * settings.sgstShareBps + 5_000) / 10_000);
		const cgstRateBps = totalRateBps - sgstRateBps;

		settings.slabs = [
			...settings.slabs,
			{ id: `slab-${Date.now()}`, name, totalRateBps, sgstRateBps, cgstRateBps, isDefault: false }
		];
		newSlabName = '';
		newSlabRate = '';
	}

	function removeSlab(id: string) {
		if (settings.slabs.length <= 1) return;
		const next = settings.slabs.filter((s) => s.id !== id);
		if (!next.some((s) => s.isDefault)) next[0] = { ...next[0], isDefault: true };
		settings.slabs = next;
	}

	async function handleSave() {
		if (saving || loading) return;
		saveError = '';
		saveMessage = '';
		const cleanBusinessName = settings.companyName.trim() || 'SVP';
		settings.companyName = cleanBusinessName;
		general = { ...general, businessName: cleanBusinessName };
		saveGeneralPreferences(general);
		savePrinterPreferences(printerPrefs);

		if (activeTab === 'printer') {
			saveMessage = 'Printer settings saved.';
			return;
		}
		if (offlineNotice) {
			saveMessage = 'Business name & display preferences saved locally.';
			return;
		}

		if (activeTab === 'alerts') {
			const normalizedPort = Number(notifications.smtpPort);
			if (
				notifications.emailEnabled &&
				(!Number.isInteger(normalizedPort) || normalizedPort < 1 || normalizedPort > 65535)
			) {
				saveError = 'SMTP port must be between 1 and 65535.';
				return;
			}
			const notifPayload: NotificationSettings = {
				...notifications,
				smtpPort:
					Number.isInteger(normalizedPort) && normalizedPort >= 1 && normalizedPort <= 65535
						? normalizedPort
						: 587
			};
			saving = true;
			const notifRes = await saveNotificationSettings(notifPayload);
			if (!notifRes.ok) {
				saving = false;
				saveError = notifRes.error.message;
				return;
			}
			notifications = notifRes.data;
			if (formulasValid) {
				const taxRes = await saveTaxSettings(settings);
				if (taxRes.ok) {
					settings = taxRes.data;
					window.dispatchEvent(new Event('desktop-billing:tax-changed'));
				}
			}
			saving = false;
			saveMessage = 'Alert & notification settings saved.';
			return;
		}

		if (!formulasValid) {
			saveError = 'Invalid custom formula in Tax & GST settings.';
			return;
		}
		saving = true;
		const taxRes = await saveTaxSettings(settings);
		saving = false;
		if (!taxRes.ok) {
			saveError = taxRes.error.message;
			return;
		}
		settings = taxRes.data;
		window.dispatchEvent(new Event('desktop-billing:tax-changed'));
		saveMessage = activeTab === 'general' ? 'General & store settings saved.' : 'GST & tax rules saved.';
	}

	function handleShortcut(event: KeyboardEvent) {
		if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
			event.preventDefault();
			void handleSave();
		}
	}
</script>

<svelte:head>
	<title>Settings · Desktop Billing</title>
</svelte:head>
<svelte:window onkeydown={handleShortcut} />

<AppShell title="Settings" subtitle="General, Tax & GST, and Alerts" currentPath="/settings">
	<div class="space-y-gutter-lg pb-24 sm:pb-gutter-xl">
		<!-- Header + Save -->
		<div class="flex flex-col gap-gutter-md sm:flex-row sm:items-end sm:justify-between">
			<div>
				<h1 class="font-heading text-headline-lg font-bold text-on-surface">{t(general.language, 'settings.title')}</h1>
				<p class="mt-gutter-xs text-body-sm text-on-surface-variant">
					{t(general.language, 'settings.subtitle')}
				</p>
			</div>
			<Button class="hidden rounded-sm sm:inline-flex" disabled={saving || loading} onclick={handleSave}>
				<Save />
				{saving ? 'Saving…' : t(general.language, 'settings.save')}
			</Button>
		</div>

		<!-- Settings Sub-Navigation -->
		<nav
			aria-label="Settings sections"
			class="-mx-page-margin overflow-x-auto border-b border-outline-variant bg-surface px-page-margin"
		>
			<div class="flex min-w-max items-center gap-gutter-md" role="tablist">
				<button
					type="button"
					role="tab"
					aria-selected={activeTab === 'general'}
					onclick={() => {
						activeTab = 'general';
						if (typeof window !== 'undefined') window.location.hash = 'general';
						saveMessage = '';
						saveError = '';
					}}
					class="inline-flex min-h-11 cursor-pointer items-center gap-gutter-xs border-b-2 px-gutter-xs text-label-lg whitespace-nowrap transition-colors {activeTab ===
					'general'
						? 'border-primary font-semibold text-primary'
						: 'border-transparent text-on-surface-variant hover:text-on-surface'}"
				>
					<SlidersHorizontal class="size-4" />
					{t(general.language, 'nav.general')}
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={activeTab === 'cheatsheet'}
					onclick={() => {
						activeTab = 'cheatsheet';
						if (typeof window !== 'undefined') window.location.hash = 'cheatsheet';
						saveMessage = '';
						saveError = '';
					}}
					class="inline-flex min-h-11 cursor-pointer items-center gap-gutter-xs border-b-2 px-gutter-xs text-label-lg whitespace-nowrap transition-colors {activeTab ===
					'cheatsheet'
						? 'border-primary font-semibold text-primary'
						: 'border-transparent text-on-surface-variant hover:text-on-surface'}"
				>
					<Keyboard class="size-4" />
					Cheat Sheet
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={activeTab === 'tax'}
					onclick={() => {
						activeTab = 'tax';
						if (typeof window !== 'undefined') window.location.hash = 'tax';
						saveMessage = '';
						saveError = '';
					}}
					class="inline-flex min-h-11 cursor-pointer items-center gap-gutter-xs border-b-2 px-gutter-xs text-label-lg whitespace-nowrap transition-colors {activeTab ===
					'tax'
						? 'border-primary font-semibold text-primary'
						: 'border-transparent text-on-surface-variant hover:text-on-surface'}"
				>
					<Percent class="size-4" />
					{t(general.language, 'nav.taxGst')}
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={activeTab === 'printer'}
					onclick={() => {
						activeTab = 'printer';
						if (typeof window !== 'undefined') window.location.hash = 'printer';
						saveMessage = '';
						saveError = '';
						if (systemPrinters.length === 0) void detectPrinters();
					}}
					class="inline-flex min-h-11 cursor-pointer items-center gap-gutter-xs border-b-2 px-gutter-xs text-label-lg whitespace-nowrap transition-colors {activeTab ===
					'printer'
						? 'border-primary font-semibold text-primary'
						: 'border-transparent text-on-surface-variant hover:text-on-surface'}"
				>
					<Printer class="size-4" />
					Printer
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={activeTab === 'alerts'}
					onclick={() => {
						activeTab = 'alerts';
						if (typeof window !== 'undefined') window.location.hash = 'alerts';
						saveMessage = '';
						saveError = '';
					}}
					class="inline-flex min-h-11 cursor-pointer items-center gap-gutter-xs border-b-2 px-gutter-xs text-label-lg whitespace-nowrap transition-colors {activeTab ===
					'alerts'
						? 'border-primary font-semibold text-primary'
						: 'border-transparent text-on-surface-variant hover:text-on-surface'}"
				>
					<Bell class="size-4" />
					{t(general.language, 'nav.alerts')}
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={activeTab === 'technical'}
					onclick={() => {
						activeTab = 'technical';
						if (typeof window !== 'undefined') window.location.hash = 'technical';
						saveMessage = '';
						saveError = '';
					}}
					class="inline-flex min-h-11 cursor-pointer items-center gap-gutter-xs border-b-2 px-gutter-xs text-label-lg whitespace-nowrap transition-colors {activeTab ===
					'technical'
						? 'border-primary font-semibold text-primary'
						: 'border-transparent text-on-surface-variant hover:text-on-surface'}"
				>
					<Wrench class="size-4" />
					Technical
				</button>
			</div>
		</nav>

		{#if offlineNotice}
			<div class="rounded-card border border-warning bg-warning-container p-gutter-md text-body-sm text-on-warning-container" role="status">
				Preview mode: display preferences apply immediately; open the desktop app to save store, GST, and alert rules to SQLite.
			</div>
		{/if}
		{#if saveError}
			<div class="rounded-card border border-error bg-error-container p-gutter-md text-body-sm text-on-error-container" role="alert">
				{saveError}
			</div>
		{/if}
		{#if saveMessage}
			<div class="flex items-center gap-gutter-sm rounded-card border border-success bg-success-container p-gutter-md text-body-sm text-on-success-container" role="status">
				<CheckCircle2 class="size-4 shrink-0" />
				{saveMessage}
			</div>
		{/if}

		<!-- TAB 1: GENERAL (Business Profile + SVP Brand Logo, Display, Updates) -->
		{#if activeTab === 'general'}
			<div class="max-w-4xl space-y-gutter-lg">
				<section class="space-y-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg">
					<div class="flex flex-wrap items-center justify-between gap-gutter-sm">
						<div>
							<h2 class="font-heading text-headline-md font-semibold text-on-surface">
								{t(general.language, 'settings.storeProfile')}
							</h2>
							<p class="text-body-sm text-on-surface-variant">
								Configure your business name — displayed across the app and printed beside the official SVP brand logo on all bills, estimations, and reports.
							</p>
						</div>
						<div class="flex items-center gap-gutter-sm rounded-sm border border-outline-variant bg-surface-container-low px-gutter-md py-gutter-xs">
							<img
								src={isSafeBrandLogoDataUrl(general.brandLogoDataUrl) ? general.brandLogoDataUrl : '/company-logo.svg'}
								alt={settings.companyName.trim() || 'SVP'}
								class="h-10 max-w-28 w-auto shrink-0 rounded-xs object-contain"
							/>
							<div class="min-w-0">
								<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">Print &amp; Topbar Preview</span>
								<span class="block max-w-44 truncate font-heading text-body-md font-bold text-primary">
									{settings.companyName.trim() || 'SVP'}
								</span>
							</div>
						</div>
					</div>
					<div class="grid gap-gutter-md sm:grid-cols-2">
						<div class="space-y-gutter-xs">
							<Label for="company-name">{t(general.language, 'settings.shopName')}</Label>
							<Input
								id="company-name"
								class="rounded-sm"
								placeholder="e.g., SVP Electrical & Plumbing"
								bind:value={settings.companyName}
								oninput={(e) =>
									updateGeneral('businessName', e.currentTarget.value.trim() || 'SVP')}
								maxlength={160}
							/>
						</div>
						<div class="space-y-gutter-xs">
							<Label for="home-state">{t(general.language, 'settings.homeState')}</Label>
							<select
								id="home-state"
								bind:value={settings.homeState}
								class="flex h-10 w-full rounded-sm border border-outline-variant bg-surface px-gutter-sm text-body-md text-on-surface focus:border-primary focus:outline-none"
							>
								{#each INDIAN_STATES as st (st)}
									<option value={st}>{st}</option>
								{/each}
							</select>
						</div>
						<div class="space-y-gutter-xs sm:col-span-2 sm:max-w-md">
							<Label for="gstin">GSTIN (optional)</Label>
							<Input
								id="gstin"
								class="tabular-mono rounded-sm uppercase"
								placeholder="33AABCU9603R1ZM"
								maxlength={15}
								bind:value={settings.gstin}
							/>
						</div>
					</div>

					<!-- Secure Brand Logo Upload & Anti-Steganography Sanitizer (#62) -->
					<div class="space-y-gutter-sm border-t border-outline-variant pt-gutter-md">
						<div class="flex flex-wrap items-center justify-between gap-gutter-sm">
							<div>
								<h3 class="text-label-lg font-semibold text-on-surface">Brand Logo Image (Security Sanitized)</h3>
								<p class="text-label-sm text-on-surface-variant">
									Only PNG, JPEG, or WebP in standard brand ratios ({ALLOWED_BRAND_ASPECT_RATIOS.map((r) => r.id).join(', ')} · 64–2048px · max 2 MB). Blocks SVG/XSS, polyglots, trailing bytes, EXIF metadata, and LSB steganography.
								</p>
							</div>
							<div class="flex flex-wrap items-center gap-gutter-xs">
								<input
									bind:this={logoFileInput}
									type="file"
									accept="image/png,image/jpeg,image/webp"
									class="hidden"
									onchange={handleBrandLogoUpload}
								/>
								<Button
									type="button"
									size="sm"
									variant="outline"
									class="rounded-sm bg-surface"
									disabled={logoUploading}
									onclick={() => logoFileInput?.click()}
								>
									<Upload class="size-4" />
									{logoUploading ? 'Sanitizing…' : 'Upload Brand Logo'}
								</Button>
								{#if general.brandLogoDataUrl}
									<Button
										type="button"
										size="sm"
										variant="outline"
										class="rounded-sm bg-surface"
										onclick={resetBrandLogo}
									>
										Reset to Default SVP
									</Button>
								{/if}
								<Button
									type="button"
									size="sm"
									class="rounded-sm"
									disabled={saving || loading}
									onclick={handleSave}
								>
									<Save class="size-4" />
									{saving ? 'Saving…' : 'Save Brand & Store'}
								</Button>
							</div>
						</div>
						{#if general.brandLogoMeta}
							<div class="flex flex-wrap items-center gap-gutter-xs text-label-sm text-on-surface-variant">
								<Badge class="bg-success-container text-on-success-container">
									<ShieldCheck class="size-3.5" /> Sanitized PNG
								</Badge>
								<span class="tabular-mono">
									Ratio {general.brandLogoMeta.aspectLabel} · {general.brandLogoMeta.width}×{general.brandLogoMeta.height}px · EXIF &amp; Stego Scrubbed
								</span>
							</div>
						{/if}
						{#if logoError}
							<div class="rounded-sm border border-error bg-error-container px-gutter-md py-gutter-sm text-body-sm text-on-error-container" role="alert">
								{logoError}
							</div>
						{/if}
						{#if logoSuccess}
							<div class="rounded-sm border border-success bg-success-container px-gutter-md py-gutter-sm text-body-sm text-on-success-container" role="status">
								{logoSuccess}
							</div>
						{/if}
					</div>
				</section>

				<section class="space-y-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg">
					<h2 class="font-heading text-headline-md font-semibold text-on-surface">
						{t(general.language, 'settings.appearanceTitle')}
					</h2>
					<div class="grid gap-gutter-md sm:grid-cols-2">
						<div class="space-y-gutter-xs">
							<Label for="pref-language">{t(general.language, 'settings.language')}</Label>
							<select
								id="pref-language"
								value={general.language}
								onchange={(e) => updateGeneral('language', e.currentTarget.value as AppLanguage)}
								class="flex h-10 w-full rounded-sm border border-outline-variant bg-surface px-gutter-sm text-body-md text-on-surface focus:border-primary focus:outline-none"
							>
								<option value="en">English</option>
								<option value="ta">தமிழ் (Tamil)</option>
								<option value="en-ta">English + தமிழ் (Bilingual)</option>
							</select>
						</div>

						<div class="space-y-gutter-xs">
							<Label for="pref-font">{t(general.language, 'settings.fontFamily')}</Label>
							<select
								id="pref-font"
								value={general.fontPreset}
								onchange={(e) => updateGeneral('fontPreset', e.currentTarget.value as AppFontPreset)}
								class="flex h-10 w-full rounded-sm border border-outline-variant bg-surface px-gutter-sm text-body-md text-on-surface focus:border-primary focus:outline-none"
							>
								<option value="stitch">Default (Public Sans + Manrope)</option>
								<option value="system">System UI Sans</option>
								<option value="mono">High-Legibility Monospace</option>
							</select>
						</div>

						<div class="space-y-gutter-xs sm:col-span-2">
							<Label>{t(general.language, 'settings.fontSize')}</Label>
							<div class="grid grid-cols-2 gap-gutter-sm sm:grid-cols-4">
								{#each [
									{ id: 'compact', label: 'Small (92%)' },
									{ id: 'normal', label: 'Normal (100%)' },
									{ id: 'large', label: 'Large (112%)' },
									{ id: 'xlarge', label: 'Extra Large (120%)' }
								] as opt (opt.id)}
									<Button
										type="button"
										size="sm"
										variant={general.fontScale === opt.id ? 'default' : 'outline'}
										aria-pressed={general.fontScale === opt.id}
										class="min-h-10 rounded-sm"
										onclick={() => updateGeneral('fontScale', opt.id as AppFontScale)}
									>
										{opt.label}
									</Button>
								{/each}
							</div>
						</div>

						<div class="space-y-gutter-xs sm:col-span-2">
							<Label>{t(general.language, 'settings.density')}</Label>
							<div class="grid grid-cols-2 gap-gutter-sm sm:max-w-md">
								<Button
									type="button"
									size="sm"
									variant={general.density === 'comfortable' ? 'default' : 'outline'}
									aria-pressed={general.density === 'comfortable'}
									class="min-h-10 rounded-sm"
									onclick={() => updateGeneral('density', 'comfortable')}
								>
									Comfortable
								</Button>
								<Button
									type="button"
									size="sm"
									variant={general.density === 'compact' ? 'default' : 'outline'}
									aria-pressed={general.density === 'compact'}
									class="min-h-10 rounded-sm"
									onclick={() => updateGeneral('density', 'compact')}
								>
									Compact Counter
								</Button>
							</div>
						</div>
					</div>
				</section>
			</div>

		<!-- TAB: QUICK PRODUCT CHEAT SHEET (#65) -->
		{:else if activeTab === 'cheatsheet'}
			<div class="max-w-5xl space-y-gutter-lg">
				<section class="space-y-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg">
					<div class="flex flex-wrap items-start justify-between gap-gutter-md">
						<div>
							<div class="flex flex-wrap items-center gap-gutter-sm">
								<Keyboard class="size-4 text-primary" aria-hidden="true" />
								<h2 class="font-heading text-headline-md font-semibold text-on-surface">
									Billing Quick Product Cheat Sheet
								</h2>
								<Badge class="bg-primary-tint text-on-primary-tint">
									{Object.keys(cheatSheet.entries).length} / {cheatProducts.length} mapped
								</Badge>
							</div>
							<p class="mt-gutter-xs text-body-sm text-on-surface-variant">
								Assign a short, guaranteed-unique code (e.g., <span class="tabular-mono">1</span>, <span class="tabular-mono">W1</span>, <span class="tabular-mono">P25</span>) per product for instant Billing entry via keyboard shortcut. Scales to thousands of SKUs.
							</p>
						</div>
						<Button
							type="button"
							size="sm"
							class="rounded-sm"
							onclick={handleAutoAssignCheatCodes}
						>
							<WandSparkles class="size-4" />
							Auto-Assign Unique Codes
						</Button>
					</div>

					<div class="grid gap-gutter-md sm:grid-cols-2">
						<div class="space-y-gutter-xs">
							<Label for="cheatsheet-shortcut-select">Billing Shortcut Key</Label>
							<select
								id="cheatsheet-shortcut-select"
								value={cheatSheet.shortcutKey}
								onchange={(e) =>
									updateCheatSheetShortcut(e.currentTarget.value as CheatSheetShortcutKey)}
								class="flex h-10 w-full rounded-sm border border-outline-variant bg-surface px-gutter-sm text-body-md text-on-surface focus:border-primary focus:outline-none"
							>
								{#each CHEAT_SHEET_SHORTCUT_OPTIONS as opt (opt.value)}
									<option value={opt.value}>{opt.label}</option>
								{/each}
							</select>
							<p class="text-label-sm text-on-surface-variant">
								Press <kbd class="tabular-mono rounded-xs border border-outline-variant bg-surface-container px-1">{cheatSheet.shortcutKey}</kbd> on the Billing Counter to open &amp; focus the Quick Cheat Sheet immediately.
							</p>
						</div>

						<div class="flex flex-col justify-end space-y-gutter-xs">
							<Label>Billing Toolbar Button</Label>
							<Button
								type="button"
								size="sm"
								variant={cheatSheet.showBarInBilling ? 'default' : 'outline'}
								aria-pressed={cheatSheet.showBarInBilling}
								class="h-10 justify-start rounded-sm"
								onclick={toggleCheatSheetBar}
							>
								{cheatSheet.showBarInBilling
									? `Visible in Billing (${cheatSheet.shortcutKey} button)`
									: 'Hidden in Billing toolbar (shortcut still works)'}
							</Button>
						</div>
					</div>

					{#if cheatError}
						<div class="rounded-sm border border-error bg-error-container px-gutter-md py-gutter-sm text-body-sm text-on-error-container" role="alert">
							{cheatError}
						</div>
					{/if}
					{#if cheatSuccess}
						<div class="rounded-sm border border-success bg-success-container px-gutter-md py-gutter-sm text-body-sm text-on-success-container" role="status">
							{cheatSuccess}
						</div>
					{/if}

					<!-- Search & Filter Bar -->
					<div class="flex flex-col justify-between gap-gutter-sm sm:flex-row sm:items-center">
						<div class="relative flex-1 sm:max-w-md">
							<Search class="pointer-events-none absolute top-1/2 left-gutter-sm size-4 -translate-y-1/2 text-on-surface-variant" aria-hidden="true" />
							<Input
								type="search"
								placeholder="Filter by product name, SKU, or cheat code…"
								class="rounded-sm pl-9"
								value={cheatQuery}
								oninput={(e) => {
									cheatQuery = e.currentTarget.value;
									cheatPage = 1;
								}}
							/>
						</div>
						<div class="inline-flex rounded-sm border border-outline-variant bg-surface-container-low p-0.5" role="group" aria-label="Filter cheat sheet products">
							{#each [
								{ id: 'all', label: 'All' },
								{ id: 'mapped', label: 'Mapped' },
								{ id: 'unmapped', label: 'Unmapped' },
								{ id: 'pinned', label: 'Pinned' }
							] as tab (tab.id)}
								<button
									type="button"
									aria-pressed={cheatFilter === tab.id}
									onclick={() => {
										cheatFilter = tab.id as 'all' | 'mapped' | 'unmapped' | 'pinned';
										cheatPage = 1;
									}}
									class="cursor-pointer rounded-sm px-gutter-sm py-1 text-label-sm font-semibold transition-colors {cheatFilter ===
									tab.id
										? 'bg-primary text-on-primary'
										: 'text-on-surface-variant hover:text-on-surface'}"
								>
									{tab.label}
								</button>
							{/each}
						</div>
					</div>

					<!-- Paginated Product Cheat-Sheet Mapping Table -->
					<div class="overflow-hidden rounded-card border border-outline-variant">
						<div class="overflow-x-auto">
							<table class="w-full border-collapse text-left">
								<thead class="border-b border-outline-variant bg-surface-container-low">
									<tr>
										<th scope="col" class="px-gutter-md py-2 text-label-sm font-semibold text-on-surface-variant uppercase">Product &amp; SKU</th>
										<th scope="col" class="w-40 px-gutter-md py-2 text-label-sm font-semibold text-on-surface-variant uppercase">Unique Code</th>
										<th scope="col" class="w-28 px-gutter-md py-2 text-right text-label-sm font-semibold text-on-surface-variant uppercase">Quick Qty</th>
										<th scope="col" class="w-28 px-gutter-md py-2 text-center text-label-sm font-semibold text-on-surface-variant uppercase">Pin Top</th>
										<th scope="col" class="w-20 px-gutter-md py-2 text-right text-label-sm font-semibold text-on-surface-variant uppercase">Clear</th>
									</tr>
								</thead>
								<tbody class="divide-y divide-outline-variant">
									{#if cheatPageSlice.items.length === 0}
										<tr>
											<td colspan={5} class="px-gutter-lg py-gutter-xl text-center text-body-sm text-on-surface-variant">
												{cheatProducts.length === 0
													? 'Add products in Inventory first to configure their Billing cheat codes.'
													: 'No products match the current filter.'}
											</td>
										</tr>
									{:else}
										{#each cheatPageSlice.items as p (p.id)}
											{@const entry = cheatSheet.entries[p.id]}
											<tr class="hover:bg-surface-container-low">
												<td class="px-gutter-md py-2">
													<div class="text-body-sm font-semibold text-on-surface">{p.name}</div>
													<div class="tabular-mono text-mono-sm text-on-surface-variant">
														{p.sku} · ₹{formatMinorUnits(p.unitPriceMinor)} / {p.unit}
													</div>
												</td>
												<td class="px-gutter-md py-2">
													<input
														type="text"
														maxlength={12}
														aria-label={`Unique cheat code for ${p.name}`}
														placeholder="e.g. 1 or W1"
														value={entry?.code ?? ''}
														onchange={(e) => {
															const nextVal = e.currentTarget.value;
															handleSaveProductCheat(
																p.id,
																nextVal,
																entry?.quickQty ?? 1,
																entry?.pinned ?? false
															);
															e.currentTarget.value = cheatSheet.entries[p.id]?.code ?? '';
														}}
														class="tabular-mono h-8 w-full rounded-sm border border-outline-variant bg-surface px-2 text-mono-sm font-semibold uppercase text-on-surface focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
													/>
												</td>
												<td class="px-gutter-md py-2 text-right">
													<input
														type="number"
														min={1}
														max={10000}
														disabled={!entry}
														aria-label={`Quick quantity for ${p.name}`}
														value={entry?.quickQty ?? 1}
														onchange={(e) => {
															if (!entry) return;
															handleSaveProductCheat(
																p.id,
																entry.code,
																Number(e.currentTarget.value) || 1,
																entry.pinned
															);
														}}
														class="tabular-mono h-8 w-20 rounded-sm border border-outline-variant bg-surface px-2 text-right text-mono-sm text-on-surface disabled:opacity-45"
													/>
												</td>
												<td class="px-gutter-md py-2 text-center">
													<button
														type="button"
														disabled={!entry}
														aria-pressed={Boolean(entry?.pinned)}
														aria-label={`Pin ${p.name} to top of cheat sheet`}
														onclick={() => {
															if (!entry) return;
															handleSaveProductCheat(p.id, entry.code, entry.quickQty, !entry.pinned);
														}}
														class="inline-flex h-8 cursor-pointer items-center gap-1 rounded-sm border px-2 text-label-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 {entry?.pinned
															? 'border-primary bg-primary-tint text-on-primary-tint'
															: 'border-outline-variant bg-surface text-on-surface-variant hover:text-on-surface'}"
													>
														<Pin class="size-3.5" aria-hidden="true" />
														{entry?.pinned ? 'Pinned' : 'Pin'}
													</button>
												</td>
												<td class="px-gutter-md py-2 text-right">
													<button
														type="button"
														disabled={!entry}
														aria-label={`Clear cheat code for ${p.name}`}
														onclick={() => handleSaveProductCheat(p.id, '', 1, false)}
														class="inline-flex size-8 cursor-pointer items-center justify-center rounded-sm text-on-surface-variant hover:bg-error-container hover:text-error disabled:cursor-not-allowed disabled:opacity-35"
													>
														<Trash2 class="size-4" aria-hidden="true" />
													</button>
												</td>
											</tr>
										{/each}
									{/if}
								</tbody>
							</table>
						</div>
						<PaginationBar
							totalItems={filteredCheatProducts.length}
							bind:page={cheatPage}
							bind:pageSize={cheatPageSize}
							itemLabel="products"
						/>
					</div>
				</section>
			</div>

		<!-- TAB: TECHNICAL (SQLite DB Version & Backup, Updates, Local AI, Staff Access & OTP) -->
		{:else if activeTab === 'technical'}
			<div class="max-w-4xl space-y-gutter-lg">
				<!-- Offline SQLite Scaling, DB App-Version Awareness, Rolling Backup & Neat Excel (.xlsx) Fallback -->
				<section class="space-y-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg">
					<div class="flex flex-wrap items-start justify-between gap-gutter-sm">
						<div>
							<div class="flex flex-wrap items-center gap-gutter-sm">
								<Database class="size-4 text-primary" aria-hidden="true" />
								<h2 class="font-heading text-headline-md font-semibold text-on-surface">
									Offline SQLite Engine, DB Versioning &amp; Neat Excel Fallback
								</h2>
								{#if sqliteHealth}
									<Badge class={sqliteHealth.integrityOk ? 'bg-success-container text-on-success-container' : 'bg-error-container text-on-error-container'}>
										{sqliteHealth.integrityOk ? `Healthy · ${sqliteHealth.journalMode.toUpperCase()}` : 'Integrity Warning'}
									</Badge>
									<Badge class="bg-primary-tint text-on-primary-tint">
										DB v{sqliteHealth.dbAppVersion} · {sqliteHealth.schemaMigrationCount} migrations
									</Badge>
								{/if}
							</div>
							<p class="mt-gutter-xs text-body-sm text-on-surface-variant">
								Version-aware WAL-tuned SQLite storage with automatic legacy upgrade hygiene, rolling snapshots, and a multi-sheet Excel (`.xlsx`) disaster-recovery mirror.
							</p>
						</div>
					</div>

					{#if sqliteHealth}
						<div class="grid grid-cols-2 gap-gutter-sm rounded-sm border border-outline-variant bg-surface-container-low p-gutter-sm text-body-sm sm:grid-cols-5">
							<div>
								<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">App / DB Version</span>
								<span class="tabular-mono font-semibold text-on-surface">
									v{sqliteHealth.appVersion} / v{sqliteHealth.dbAppVersion}
								</span>
							</div>
							<div>
								<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">Database Size</span>
								<span class="tabular-mono font-semibold text-on-surface">
									{Math.max(1, Math.round(sqliteHealth.dbSizeBytes / 1024))} KB
								</span>
							</div>
							<div>
								<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">Records</span>
								<span class="tabular-mono font-semibold text-on-surface">
									{sqliteHealth.productCount} SKUs · {sqliteHealth.invoiceCount} bills
								</span>
							</div>
							<div>
								<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">Rolling Backups</span>
								<span class="tabular-mono font-semibold text-on-surface">
									{sqliteHealth.backupCount} / 7 kept
								</span>
							</div>
							<div>
								<span class="block text-label-sm font-semibold text-on-surface-variant uppercase">Excel Queue</span>
								<span class="tabular-mono font-semibold text-on-surface">
									{emergencyBillCount} fallback bills
								</span>
							</div>
						</div>
					{/if}

					{#if sqliteStatusErr}
						<div class="rounded-sm border border-error bg-error-container px-gutter-md py-gutter-sm text-body-sm text-on-error-container" role="alert">
							{sqliteStatusErr}
						</div>
					{/if}
					{#if sqliteStatusMsg}
						<div class="rounded-sm border border-success bg-success-container px-gutter-md py-gutter-sm text-body-sm text-on-success-container" role="status">
							{sqliteStatusMsg}
						</div>
					{/if}

					<div class="flex flex-wrap items-center gap-gutter-sm">
						<Button
							type="button"
							size="sm"
							class="rounded-sm"
							disabled={sqliteActionBusy}
							onclick={handleExportExcelFallback}
						>
							<FileSpreadsheet class="size-4" />
							Export Neat Excel Fallback (.xlsx)
						</Button>
						<Button
							type="button"
							size="sm"
							variant="outline"
							class="rounded-sm bg-surface"
							disabled={sqliteActionBusy}
							onclick={handleCreateSqliteBackup}
						>
							<HardDriveDownload class="size-4" />
							Create SQLite Backup
						</Button>
						<Button
							type="button"
							size="sm"
							variant="outline"
							class="rounded-sm bg-surface"
							disabled={sqliteActionBusy}
							onclick={handleOptimizeSqlite}
						>
							Optimize SQLite
						</Button>
						<Button
							type="button"
							size="sm"
							variant="outline"
							class="rounded-sm bg-surface"
							disabled={sqliteActionBusy}
							onclick={refreshSqliteHealth}
						>
							<RefreshCw class="size-4 {sqliteActionBusy ? 'animate-spin' : ''}" />
							Check Integrity
						</Button>
					</div>
				</section>

				<!-- Mandatory Non-Disruptive Application Updates -->
				<section class="space-y-gutter-sm rounded-card border border-outline-variant bg-surface p-gutter-lg">
					<div class="flex flex-wrap items-start justify-between gap-gutter-md">
						<div>
							<div class="flex flex-wrap items-center gap-gutter-sm">
								<h2 class="font-heading text-headline-md font-semibold text-on-surface">
									Application Updates
								</h2>
								<Badge class="bg-primary-tint text-on-primary-tint">
									v{APP_VERSION} · Mandatory Policy
								</Badge>
							</div>
							<p class="mt-gutter-xs text-body-sm text-on-surface-variant">
								Updates check and download silently in the background while you keep working. Active billing carts and drafts are preserved across restarts.
							</p>
						</div>
						<div class="flex items-center gap-gutter-sm">
							<Button
								type="button"
								variant="outline"
								size="sm"
								class="rounded-sm"
								onclick={() => window.dispatchEvent(new Event('desktop-billing:check-updates'))}
							>
								Check for Updates
							</Button>
							<a
								href={GITHUB_RELEASES_PAGE}
								target="_blank"
								rel="noopener noreferrer"
								class="inline-flex h-8 items-center rounded-sm border border-outline-variant bg-surface px-3 text-label-sm font-semibold text-on-surface hover:bg-surface-container-low"
							>
								Release Notes
							</a>
						</div>
					</div>
					<p class="tabular-mono text-mono-sm text-on-surface-variant">
						{#if updateState.phase === 'up-to-date'}
							Status: Up to date (v{APP_VERSION})
						{:else if updateState.phase === 'downloading'}
							Status: Downloading v{updateState.latestVersion} in background ({updateState.progressPercent ?? 0}%)…
						{:else if updateState.phase === 'ready'}
							Status: Mandatory update v{updateState.latestVersion} downloaded — ready to install & relaunch.
						{:else if updateState.phase === 'available'}
							Status: Mandatory update v{updateState.latestVersion} available.
						{:else}
							Status: Automatic background checks active (every 30 min when online).
						{/if}
					</p>
				</section>

				<!-- Local AI Assistant (Ollama) — Opposite-Choice Toggle & Multitasking-Safe Sizing -->
				<section class="space-y-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg">
					<div class="flex flex-wrap items-start justify-between gap-gutter-md">
						<div>
							<div class="flex items-center gap-gutter-sm">
								<Sparkles class="size-4 text-primary" aria-hidden="true" />
								<h2 class="font-heading text-headline-md font-semibold text-on-surface">
									{t(general.language, 'settings.localAiTitle')}
								</h2>
								<Badge
									class={general.aiEnabled
										? 'bg-success-container text-on-success-container'
										: 'bg-surface-container text-on-surface-variant'}
								>
									{general.aiEnabled ? 'Enabled' : 'Disabled'}
								</Badge>
							</div>
							<p class="mt-gutter-xs text-body-sm text-on-surface-variant">
								Runs privately offline via Ollama. Reserves at least 60% of your RAM (minimum 4 GB) so other apps stay fast while multitasking.
							</p>
						</div>
						<div class="flex flex-wrap items-center gap-gutter-sm">
							{#if general.aiEnabled}
								<Button
									type="button"
									variant="outline"
									size="sm"
									class="rounded-sm"
									onclick={() => toggleLocalAi(false)}
								>
									Disable Local AI
								</Button>
							{:else}
								<Button
									type="button"
									size="sm"
									class="rounded-sm"
									onclick={() => toggleLocalAi(true)}
								>
									Enable Local AI
								</Button>
							{/if}
							<Button
								type="button"
								variant="outline"
								size="sm"
								class="rounded-sm"
								disabled={aiChecking}
								onclick={inspectLocalAi}
							>
								{aiChecking ? 'Checking…' : 'Check System & Ollama'}
							</Button>
						</div>
					</div>

					{#if aiStatusError}
						<div class="rounded-sm border border-warning bg-warning-container p-gutter-sm text-body-sm text-on-warning-container" role="status">
							{aiStatusError}
						</div>
					{/if}
					{#if aiStatusMessage}
						<div class="rounded-sm border border-success bg-success-container p-gutter-sm text-body-sm text-on-success-container" role="status">
							{aiStatusMessage}
						</div>
					{/if}

					{#if aiEnv}
						{@const isMobileHost = typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)}
						{@const compat = assessLocalAiCompatibility(aiEnv, isMobileHost)}

						{#if compat.status === 'unsupported'}
							<div
								role="status"
								class="space-y-gutter-xs rounded-sm border border-outline-variant bg-surface-container-low p-gutter-md text-body-sm text-on-surface-variant"
							>
								<p class="font-semibold text-on-surface">{t(general.language, 'ai.incompatibleTitle')}</p>
								<p>{t(general.language, 'ai.incompatibleDetail')}</p>
							</div>
						{:else if compat.status === 'needs-upgrade'}
							<div
								role="status"
								class="space-y-gutter-xs rounded-sm border border-warning bg-warning-container p-gutter-md text-body-sm text-on-warning-container"
							>
								<p class="font-semibold">{t(general.language, 'ai.upgradeNeededTitle')}</p>
								<p>{t(general.language, 'ai.upgradeSuggestions')}</p>
								<ul class="list-disc space-y-1 pl-5">
									{#if compat.gaps.includes('ram')}
										<li>{t(general.language, 'ai.ramLacking')}</li>
									{/if}
									{#if compat.gaps.includes('disk')}
										<li>{t(general.language, 'ai.diskLacking')}</li>
									{/if}
									{#if compat.gaps.includes('ollama')}
										<li>{t(general.language, 'ai.ollamaLacking')}</li>
									{/if}
								</ul>
							</div>
						{/if}

						<dl class="grid grid-cols-2 gap-gutter-sm sm:grid-cols-4">
							<div class="rounded-sm border border-outline-variant bg-surface-container-low p-gutter-sm">
								<dt class="text-label-sm font-semibold text-on-surface-variant uppercase">Total RAM</dt>
								<dd class="tabular-mono mt-1 text-mono-md font-semibold text-on-surface">
									{(aiEnv.totalRamMb / 1024).toFixed(1)} GB
								</dd>
							</div>
							<div class="rounded-sm border border-outline-variant bg-surface-container-low p-gutter-sm">
								<dt class="text-label-sm font-semibold text-on-surface-variant uppercase">Multitask Reserve</dt>
								<dd class="tabular-mono mt-1 text-mono-md font-semibold text-success">
									{(aiEnv.multitaskingHeadroomMb / 1024).toFixed(1)} GB
								</dd>
							</div>
							<div class="rounded-sm border border-outline-variant bg-surface-container-low p-gutter-sm">
								<dt class="text-label-sm font-semibold text-on-surface-variant uppercase">Safe AI Budget</dt>
								<dd class="tabular-mono mt-1 text-mono-md font-semibold text-primary">
									{(aiEnv.safeAiRamMb / 1024).toFixed(1)} GB
								</dd>
							</div>
							<div class="rounded-sm border border-outline-variant bg-surface-container-low p-gutter-sm">
								<dt class="text-label-sm font-semibold text-on-surface-variant uppercase">Recommended</dt>
								<dd class="tabular-mono mt-1 text-mono-md font-semibold text-on-surface">
									{aiEnv.recommendedModel ?? 'Off'}
								</dd>
							</div>
						</dl>

						<p class="text-body-sm text-on-surface-variant">
							<strong>{aiEnv.tierLabel}:</strong> {aiEnv.reason}
						</p>

						{#if aiEnv.ollamaInstalled && aiEnv.canRunLocalAi}
							<div class="flex flex-wrap items-end gap-gutter-md">
								<div class="min-w-48 space-y-gutter-xs">
									<Label for="local-ai-model">Multitasking-safe model</Label>
									<select
										id="local-ai-model"
										value={general.aiModel || aiEnv.recommendedModel || aiEnv.safeModels[0] || 'qwen2.5:1.5b'}
										onchange={(e) => selectLocalAiModel(e.currentTarget.value)}
										class="flex h-10 w-full rounded-sm border border-outline-variant bg-surface px-gutter-sm text-body-md text-on-surface focus:border-primary focus:outline-none"
									>
										{#each (aiEnv.safeModels.length > 0 ? aiEnv.safeModels : ALLOWED_LOCAL_AI_MODELS) as modelTag (modelTag)}
											<option value={modelTag}>{modelTag}</option>
										{/each}
									</select>
								</div>
								<Button
									type="button"
									size="sm"
									class="min-h-10 rounded-sm"
									disabled={aiPulling}
									onclick={downloadRecommendedModel}
								>
									{aiPulling ? 'Downloading…' : 'Download Selected Model'}
								</Button>
							</div>
						{/if}
					{:else}
						<p class="text-label-sm text-on-surface-variant">
							Installer scripts: <span class="tabular-mono">scripts/install-ai-setup.sh</span> (Linux/macOS) ·
							<span class="tabular-mono">scripts/install-ai-setup.ps1</span> (Windows).
						</p>
					{/if}
				</section>

				<!-- Users & Admin OTP Access Control -->
				<section class="space-y-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg">
					<div class="flex flex-wrap items-center justify-between gap-gutter-sm">
						<div class="flex items-center gap-gutter-sm">
							<ShieldCheck class="size-4 text-primary" aria-hidden="true" />
							<h2 class="font-heading text-headline-md font-semibold text-on-surface">
								{t(general.language, 'settings.usersOtpTitle')}
							</h2>
						</div>
						{#if authStatus?.session}
							<Badge
								class={authStatus.session.safeMode
									? 'bg-warning-container text-on-warning-container'
									: 'bg-success-container text-on-success-container'}
							>
								{authStatus.session.safeMode ? 'Safe Mode (Entry Only)' : `${authStatus.session.role} · Full Access`}
							</Badge>
						{/if}
					</div>
					<p class="text-body-sm text-on-surface-variant">
						Superadmin and default Safe-Mode OTP are seeded hashed from <span class="tabular-mono">.env</span> into SQLite. Issue a 10-minute one-time OTP for full staff access, or use Safe-Mode OTP for entry-only mode (blocks deletions & reversals).
					</p>

					{#if userError}
						<div class="rounded-sm border border-error bg-error-container p-gutter-sm text-body-sm text-on-error-container" role="alert">
							{userError}
						</div>
					{/if}

					{#if issuedOtp}
						<div class="flex flex-wrap items-center justify-between gap-gutter-sm rounded-sm border border-success bg-success-container p-gutter-md text-body-sm text-on-success-container" role="status">
							<span>
								One-time OTP for <strong>{issuedOtp.userName}</strong> (<span class="tabular-mono">{issuedOtp.mobile}</span>):
								<strong class="tabular-mono ml-1 text-mono-md">{issuedOtp.otp}</strong>
							</span>
							<span class="text-label-sm">Valid 10 min · Single use</span>
						</div>
					{/if}

					{#if authUsers.length > 0}
						<div class="overflow-hidden rounded-sm border border-outline-variant">
							<table class="w-full border-collapse text-left">
								<thead class="border-b border-outline-variant bg-surface-container-low">
									<tr>
										<th scope="col" class="px-gutter-md py-2 text-label-sm font-semibold text-on-surface-variant uppercase">Name</th>
										<th scope="col" class="px-gutter-md py-2 text-label-sm font-semibold text-on-surface-variant uppercase">Mobile</th>
										<th scope="col" class="px-gutter-md py-2 text-label-sm font-semibold text-on-surface-variant uppercase">Role</th>
										<th scope="col" class="px-gutter-md py-2 text-right text-label-sm font-semibold text-on-surface-variant uppercase">Admin OTP</th>
									</tr>
								</thead>
								<tbody class="divide-y divide-outline-variant">
									{#each usersPageSlice.items as u (u.id)}
										<tr>
											<td class="px-gutter-md py-2 text-body-sm font-medium text-on-surface">{u.name}</td>
											<td class="tabular-mono px-gutter-md py-2 text-mono-sm text-on-surface-variant">{u.mobile}</td>
											<td class="px-gutter-md py-2"><Badge class="bg-surface-container text-on-surface-variant">{u.role}</Badge></td>
											<td class="px-gutter-md py-2 text-right">
												<Button
													type="button"
													size="sm"
													variant="outline"
													class="h-7 rounded-sm text-label-sm"
													disabled={userActionPending || authStatus?.session?.safeMode}
													onclick={() => handleGenerateOtp(u.mobile)}
												>
													Generate OTP
												</Button>
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
							<PaginationBar
								totalItems={authUsers.length}
								bind:page={usersPage}
								bind:pageSize={usersPageSize}
								pageSizes={[10, 25, 50]}
								itemLabel="users"
							/>
						</div>
					{/if}

					{#if authStatus?.session && !authStatus.session.safeMode && (authStatus.session.role === 'superadmin' || authStatus.session.role === 'admin')}
						<form class="grid gap-gutter-sm sm:grid-cols-4" onsubmit={handleAddUser}>
							<Input placeholder="Staff name" class="rounded-sm" bind:value={newUserName} />
							<Input type="tel" placeholder="Mobile number" class="tabular-mono rounded-sm" bind:value={newUserMobile} />
							<select
								bind:value={newUserRole}
								class="flex h-10 w-full rounded-sm border border-outline-variant bg-surface px-gutter-sm text-body-sm text-on-surface"
							>
								<option value="cashier">Cashier</option>
								<option value="accountant">Accountant</option>
								<option value="admin">Admin</option>
							</select>
							<Button type="submit" size="sm" class="min-h-10 rounded-sm" disabled={userActionPending}>
								Add Staff
							</Button>
						</form>
					{/if}
				</section>
			</div>

		<!-- TAB 2: TAX & GST -->
		{:else if activeTab === 'tax'}
			<div class="grid gap-gutter-lg lg:grid-cols-12">
				<div class="space-y-gutter-lg lg:col-span-8">
					<section class="space-y-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg">
						<div class="grid gap-gutter-lg sm:grid-cols-2">
							<div class="space-y-gutter-sm">
								<h2 class="font-heading text-headline-md font-semibold text-on-surface">Pricing Mode</h2>
								<div class="grid grid-cols-2 gap-gutter-sm">
									<Button
										type="button"
										size="sm"
										variant={settings.pricingMode === 'exclusive' ? 'default' : 'outline'}
										aria-pressed={settings.pricingMode === 'exclusive'}
										class="min-h-10 rounded-sm"
										onclick={() => (settings.pricingMode = 'exclusive')}
									>
										Add GST on top
									</Button>
									<Button
										type="button"
										size="sm"
										variant={settings.pricingMode === 'inclusive' ? 'default' : 'outline'}
										aria-pressed={settings.pricingMode === 'inclusive'}
										class="min-h-10 rounded-sm"
										onclick={() => (settings.pricingMode = 'inclusive')}
									>
										GST included
									</Button>
								</div>
							</div>

							<div class="space-y-gutter-sm">
								<h2 class="font-heading text-headline-md font-semibold text-on-surface">
									{general.language === 'ta' ? 'GST கணக்கீட்டு முறை' : 'Apply GST On'}
								</h2>
								<div class="grid grid-cols-2 gap-gutter-sm">
									<Button
										type="button"
										size="sm"
										variant={settings.gstScope === 'per-product' ? 'default' : 'outline'}
										aria-pressed={settings.gstScope === 'per-product'}
										class="min-h-10 rounded-sm"
										onclick={() => (settings.gstScope = 'per-product')}
									>
										{general.language === 'ta' ? 'பொருள் வாரியாக' : 'Per Product'}
									</Button>
									<Button
										type="button"
										size="sm"
										variant={settings.gstScope === 'whole-bill' ? 'default' : 'outline'}
										aria-pressed={settings.gstScope === 'whole-bill'}
										class="min-h-10 rounded-sm"
										onclick={() => (settings.gstScope = 'whole-bill')}
									>
										{general.language === 'ta' ? 'முழு பில்லுக்கு' : 'Whole Bill'}
									</Button>
								</div>
								<p class="text-label-sm text-on-surface-variant">
									{settings.gstScope === 'whole-bill'
										? general.language === 'ta'
											? 'முழு பில் கூட்டுத்தொகைக்கு இயல்புநிலை GST விகிதம் ஒருமுறை கணக்கிடப்படும்.'
											: 'Applies your Default GST slab once across the entire invoice subtotal.'
										: general.language === 'ta'
											? 'ஒவ்வொரு பொருளுக்கும் அதன் சொந்த GST விகிதம் கணக்கிடப்படும்.'
											: 'Applies each product’s own GST slab per line item.'}
								</p>
							</div>
						</div>
					</section>

					<section class="space-y-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg">
						<div>
							<h2 class="font-heading text-headline-md font-semibold text-on-surface">GST Rates</h2>
							<p class="mt-gutter-xs text-body-sm text-on-surface-variant">
								State GST (SGST) and Center GST (CGST) split 50 / 50 automatically. Add or remove rates anytime.
							</p>
						</div>

						<div class="divide-y divide-outline-variant rounded-sm border border-outline-variant">
							{#each settings.slabs as slab (slab.id)}
								<div class="flex flex-wrap items-center justify-between gap-gutter-sm p-gutter-md">
									<div>
										<p class="font-medium text-on-surface">
											{slab.name}
											{#if slab.isDefault}
												<Badge class="ml-gutter-xs bg-primary-tint text-on-primary-tint">Default</Badge>
											{/if}
										</p>
										<p class="tabular-mono mt-gutter-xs text-label-sm text-on-surface-variant">
											Total {formatTaxRate(slab.totalRateBps)} → {formatTaxRate(slab.sgstRateBps)} State (SGST) + {formatTaxRate(slab.cgstRateBps)} Center (CGST)
										</p>
									</div>
									<div class="flex items-center gap-gutter-xs">
										<Button
											type="button"
											size="sm"
											variant={slab.isDefault ? 'default' : 'outline'}
											class="min-h-9 rounded-sm"
											onclick={() => setDefaultSlab(slab.id)}
										>
											{slab.isDefault ? 'Default' : 'Set Default'}
										</Button>
										<Button
											type="button"
											size="icon-sm"
											variant="ghost"
											class="min-h-9 min-w-9 rounded-sm"
											disabled={settings.slabs.length <= 1}
											aria-label={`Remove ${slab.name}`}
											onclick={() => removeSlab(slab.id)}
										>
											<Trash2 class="size-4" />
										</Button>
									</div>
								</div>
							{/each}
						</div>

						<div class="grid gap-gutter-sm pt-gutter-xs sm:grid-cols-3">
							<Input id="new-slab-name" name="newSlabName" class="rounded-sm" aria-label="New GST rate name" placeholder="Rate name (e.g., Special 15%)" bind:value={newSlabName} />
							<Input id="new-slab-rate" name="newSlabRate" class="tabular-mono rounded-sm" aria-label="GST percentage" inputmode="decimal" placeholder="Total GST % (e.g., 15)" bind:value={newSlabRate} />
							<Button type="button" variant="outline" class="min-h-10 rounded-sm" onclick={addSlab}>
								<Plus /> Add Rate
							</Button>
						</div>
						{#if slabError}
							<p class="text-label-sm text-error" role="alert">{slabError}</p>
						{/if}
					</section>

					<!-- Progressive Disclosure: Advanced -->
					<section class="rounded-card border border-outline-variant bg-surface">
						<button
							type="button"
							class="flex w-full cursor-pointer items-center justify-between p-gutter-lg text-left"
							aria-expanded={showAdvanced}
							onclick={() => (showAdvanced = !showAdvanced)}
						>
							<div>
								<h2 class="font-heading text-title-md font-semibold text-on-surface">
									Advanced: Custom State/Center Split & Rounding
								</h2>
								<p class="mt-gutter-xs text-label-sm text-on-surface-variant">
									Optional — only open if you need non-50/50 GST splits or ₹1 bill rounding.
								</p>
							</div>
							{#if showAdvanced}
								<ChevronDown class="size-5 shrink-0 text-on-surface-variant" />
							{:else}
								<ChevronRight class="size-5 shrink-0 text-on-surface-variant" />
							{/if}
						</button>

						{#if showAdvanced}
							<div class="space-y-gutter-md border-t border-outline-variant p-gutter-lg">
								<div class="grid gap-gutter-md sm:grid-cols-2">
									<div class="space-y-gutter-xs">
										<Label>State / Center Split</Label>
										<div class="grid grid-cols-2 gap-gutter-sm">
											<Button
												type="button"
												size="sm"
												variant={settings.splitMode === 'equal' ? 'default' : 'outline'}
												aria-pressed={settings.splitMode === 'equal'}
												class="min-h-10 rounded-sm"
												onclick={setEqualSplit}
											>
												50 / 50 (Standard)
											</Button>
											<Button
												type="button"
												size="sm"
												variant={settings.splitMode === 'custom' ? 'default' : 'outline'}
												aria-pressed={settings.splitMode === 'custom'}
												class="min-h-10 rounded-sm"
												onclick={() => (settings.splitMode = 'custom')}
											>
												Custom %
											</Button>
										</div>
									</div>

									<div class="space-y-gutter-xs">
										<Label for="rounding-mode">Bill Rounding</Label>
										<select
											id="rounding-mode"
											value={settings.roundToRupee ? 'nearest' : 'exact'}
											onchange={(e) => (settings.roundToRupee = e.currentTarget.value === 'nearest')}
											class="flex h-10 w-full rounded-sm border border-outline-variant bg-surface px-gutter-sm text-body-md"
										>
											<option value="exact">Exact Paise (₹0.01)</option>
											<option value="nearest">Round to Nearest ₹1</option>
										</select>
									</div>
								</div>

								{#if settings.splitMode === 'custom'}
									<div class="grid gap-gutter-md sm:grid-cols-2">
										<div class="space-y-gutter-xs">
											<Label for="sgst-share">State GST (SGST) Share (%)</Label>
											<Input
												id="sgst-share"
												class="tabular-mono rounded-sm"
												inputmode="decimal"
												value={sgstPercentInput}
												oninput={(e) => updateCustomSgstShare(e.currentTarget.value)}
											/>
										</div>
										<div class="space-y-gutter-xs">
											<Label for="cgst-share">Center GST (CGST) Share (%)</Label>
											<Input id="cgst-share" class="tabular-mono rounded-sm bg-surface-container-low" value={cgstPercentInput} readonly />
										</div>
									</div>
								{/if}
							</div>
						{/if}
					</section>
				</div>

				<!-- Right Column: Quick Bill Check -->
				<aside class="lg:col-span-4">
					<div class="sticky top-[calc(var(--layout-topbar-height)+var(--space-page-margin))] space-y-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg">
						<h2 class="font-heading text-headline-md font-semibold text-on-surface">Quick Bill Check</h2>
						<div class="grid gap-gutter-sm sm:grid-cols-2 lg:grid-cols-1">
							<div class="space-y-gutter-xs">
								<Label for="preview-price">Sample Price (₹)</Label>
								<Input id="preview-price" class="tabular-mono rounded-sm" inputmode="decimal" bind:value={samplePriceStr} />
							</div>
							<div class="space-y-gutter-xs">
								<Label for="preview-slab">GST Rate</Label>
								<select
									id="preview-slab"
									bind:value={previewSlabId}
									class="flex h-10 w-full rounded-sm border border-outline-variant bg-surface px-gutter-sm text-body-md"
								>
									{#each settings.slabs as slab (slab.id)}
										<option value={slab.id}>{slab.name}</option>
									{/each}
								</select>
							</div>
						</div>
						<div class="grid grid-cols-2 gap-gutter-sm">
							<Button type="button" size="sm" variant={!previewInterstate ? 'default' : 'outline'} aria-pressed={!previewInterstate} class="min-h-10 rounded-sm" onclick={() => (previewInterstate = false)}>
								Same State
							</Button>
							<Button type="button" size="sm" variant={previewInterstate ? 'default' : 'outline'} aria-pressed={previewInterstate} class="min-h-10 rounded-sm" onclick={() => (previewInterstate = true)}>
								Other State
							</Button>
						</div>

						<dl class="space-y-gutter-sm rounded-sm border border-outline-variant bg-surface-container-low p-gutter-md text-body-sm">
							<div class="flex justify-between">
								<dt class="text-on-surface-variant">Base Amount</dt>
								<dd class="tabular-mono font-medium">₹{formatMinorUnits(previewBreakdown.taxableMinor)}</dd>
							</div>
							{#if !previewInterstate}
								<div class="flex justify-between">
									<dt class="text-on-surface-variant">State GST (SGST)</dt>
									<dd class="tabular-mono">+₹{formatMinorUnits(previewBreakdown.sgstMinor)}</dd>
								</div>
								<div class="flex justify-between">
									<dt class="text-on-surface-variant">Center GST (CGST)</dt>
									<dd class="tabular-mono">+₹{formatMinorUnits(previewBreakdown.cgstMinor)}</dd>
								</div>
							{:else}
								<div class="flex justify-between">
									<dt class="text-on-surface-variant">Inter-State GST (IGST)</dt>
									<dd class="tabular-mono">+₹{formatMinorUnits(previewBreakdown.igstMinor)}</dd>
								</div>
							{/if}
							<div class="flex justify-between border-t border-outline-variant pt-gutter-sm font-bold text-on-surface">
								<dt>Customer Pays</dt>
								<dd class="tabular-mono text-mono-md">₹{formatMinorUnits(previewBreakdown.totalMinor)}</dd>
							</div>
						</dl>
					</div>
				</aside>
			</div>

		<!-- TAB 3: ALERTS & NOTIFICATIONS -->
		{:else}
			<div class="max-w-4xl space-y-gutter-lg">
				<section class="space-y-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg">
					<div class="flex flex-wrap items-center justify-between gap-gutter-sm">
						<div>
							<h2 class="font-heading text-headline-md font-semibold text-on-surface">
								{t(general.language, 'settings.pushTitle')}
							</h2>
							<p class="mt-gutter-xs text-body-sm text-on-surface-variant">
								Receive low-stock and out-of-stock alerts across Android, Windows, and Web.
							</p>
						</div>
						<Button
							type="button"
							size="sm"
							variant={notifications.pushEnabled ? 'default' : 'outline'}
							aria-pressed={notifications.pushEnabled}
							class="min-h-9 rounded-sm"
							onclick={() => (notifications.pushEnabled = !notifications.pushEnabled)}
						>
							<Bell class="size-4" />
							{notifications.pushEnabled ? 'Push Enabled' : 'Push Off'}
						</Button>
					</div>

					<div class="grid gap-gutter-sm rounded-sm border border-outline-variant bg-surface-container-low p-gutter-md text-label-sm sm:grid-cols-3">
						<div>
							<p class="font-semibold text-on-surface">Android</p>
							<p class="mt-gutter-xs text-on-surface-variant">Native OS channel ready</p>
						</div>
						<div>
							<p class="font-semibold text-on-surface">Windows Desktop</p>
							<p class="mt-gutter-xs text-on-surface-variant">Uses native Windows toast (check OS Focus Assist)</p>
						</div>
						<div class="space-y-gutter-xs">
							<p class="font-semibold text-on-surface">
								Web Browser:
								<span class="tabular-mono uppercase">{webPushPermission}</span>
							</p>
							{#if webPushPermission === 'default'}
								<Button type="button" size="sm" variant="outline" class="h-7 rounded-sm text-label-sm" onclick={requestWebPushPermission}>
									Check / Allow Web Push
								</Button>
							{:else if webPushPermission === 'denied'}
								<p class="text-on-surface-variant">Blocked in browser site settings</p>
							{/if}
						</div>
					</div>

					<div class="flex flex-wrap gap-gutter-sm">
						<Button
							type="button"
							size="sm"
							variant={notifications.alertOnLowStock ? 'default' : 'outline'}
							aria-pressed={notifications.alertOnLowStock}
							class="rounded-sm"
							onclick={() => (notifications.alertOnLowStock = !notifications.alertOnLowStock)}
						>
							Low-stock alerts
						</Button>
						<Button
							type="button"
							size="sm"
							variant={notifications.alertOnOutOfStock ? 'default' : 'outline'}
							aria-pressed={notifications.alertOnOutOfStock}
							class="rounded-sm"
							onclick={() => (notifications.alertOnOutOfStock = !notifications.alertOnOutOfStock)}
						>
							Out-of-stock alerts
						</Button>
						<Button
							type="button"
							size="sm"
							variant={notifications.dailySummary ? 'default' : 'outline'}
							aria-pressed={notifications.dailySummary}
							class="rounded-sm"
							onclick={() => (notifications.dailySummary = !notifications.dailySummary)}
						>
							Daily sales summary
						</Button>
					</div>
				</section>

				<section class="space-y-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg">
					<div class="flex items-center justify-between gap-gutter-sm">
						<span class="flex items-center gap-gutter-xs font-heading text-headline-md font-semibold text-on-surface">
							<Mail class="size-4 text-primary" /> {t(general.language, 'settings.emailTitle')}
						</span>
						<Button
							type="button"
							size="sm"
							variant={notifications.emailEnabled ? 'default' : 'outline'}
							aria-pressed={notifications.emailEnabled}
							class="rounded-sm"
							onclick={() => (notifications.emailEnabled = !notifications.emailEnabled)}
						>
							{notifications.emailEnabled ? 'Enabled' : 'Enable'}
						</Button>
					</div>
					{#if notifications.emailEnabled}
						<div class="grid gap-gutter-sm sm:grid-cols-3">
							<div class="space-y-gutter-xs">
								<Label for="alert-email">Alert Recipient Email</Label>
								<Input id="alert-email" type="email" class="rounded-sm" placeholder="owner@yourshop.in" bind:value={notifications.emailRecipient} />
							</div>
							<div class="space-y-gutter-xs">
								<Label for="smtp-host">SMTP Host (optional)</Label>
								<Input id="smtp-host" class="rounded-sm" placeholder="smtp.gmail.com" bind:value={notifications.smtpHost} />
							</div>
							<div class="space-y-gutter-xs">
								<Label for="smtp-port">SMTP Port</Label>
								<Input id="smtp-port" type="number" min={1} max={65535} step={1} class="tabular-mono rounded-sm" bind:value={notifications.smtpPort} />
							</div>
						</div>
						<p class="text-label-sm text-on-surface-variant">
							Keep your SMTP password in local <span class="tabular-mono">.env</span> (<span class="tabular-mono">SMTP_PASSWORD</span>) — never stored in the database.
						</p>
					{/if}
				</section>

				<section class="space-y-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg">
					<div class="flex items-center justify-between gap-gutter-sm">
						<span class="flex items-center gap-gutter-xs font-heading text-headline-md font-semibold text-on-surface">
							<Send class="size-4 text-primary" /> {t(general.language, 'settings.telegramTitle')}
						</span>
						<Button
							type="button"
							size="sm"
							variant={notifications.telegramEnabled ? 'default' : 'outline'}
							aria-pressed={notifications.telegramEnabled}
							class="rounded-sm"
							onclick={() => (notifications.telegramEnabled = !notifications.telegramEnabled)}
						>
							{notifications.telegramEnabled ? 'Enabled' : 'Enable'}
						</Button>
					</div>
					{#if notifications.telegramEnabled}
						<div class="space-y-gutter-xs sm:max-w-md">
							<Label for="telegram-chat-id">Telegram Chat ID or @channel</Label>
							<Input id="telegram-chat-id" class="tabular-mono rounded-sm" placeholder="-1001234567890 or @shop_alerts" bind:value={notifications.telegramChatId} />
						</div>
						<p class="text-label-sm text-on-surface-variant">
							Store your bot token securely in local <span class="tabular-mono">.env</span> (<span class="tabular-mono">TELEGRAM_BOT_TOKEN</span>) — never saved in plain database files.
						</p>
					{/if}
				</section>
			</div>
		{/if}

		<!-- TAB: PRINTER SUPPORT (A4 / A5 / 80mm / 58mm Thermal + Direct ESC/POS) -->
		{#if activeTab === 'printer'}
			<div class="max-w-4xl space-y-gutter-lg">
				<section class="space-y-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg">
					<div class="flex flex-wrap items-center justify-between gap-gutter-sm">
						<div>
							<h2 class="font-heading text-headline-md font-semibold text-on-surface">
								Billing Printer Setup
							</h2>
							<p class="text-body-sm text-on-surface-variant">
								Configure A4/A5 laser printers or 80mm/58mm thermal POS receipt printers (Windows & Linux CUPS).
							</p>
						</div>
						<div class="flex flex-wrap items-center gap-gutter-sm">
							<Button
								type="button"
								size="sm"
								variant="outline"
								class="rounded-sm bg-surface"
								disabled={detectingPrinters}
								onclick={detectPrinters}
							>
								<RefreshCw class="size-4 {detectingPrinters ? 'animate-spin' : ''}" />
								Detect Printers
							</Button>
							<Button
								type="button"
								size="sm"
								class="rounded-sm"
								onclick={runPrinterTestPrint}
							>
								<Printer class="size-4" />
								Print Test Bill
							</Button>
						</div>
					</div>

					{#if printerTestStatus}
						<div class="rounded-sm border border-primary/30 bg-primary-tint/40 px-gutter-md py-gutter-sm text-body-sm text-on-primary-tint" role="status">
							{printerTestStatus}
						</div>
					{/if}

					<div class="grid gap-gutter-md sm:grid-cols-2">
						<div class="space-y-gutter-xs">
							<Label for="settings-printer-name">Default Printer</Label>
							<select
								id="settings-printer-name"
								value={printerPrefs.printerName}
								onchange={(e) => updatePrinter('printerName', e.currentTarget.value)}
								class="flex h-10 w-full rounded-sm border border-outline-variant bg-surface px-gutter-sm text-body-md text-on-surface focus:border-primary focus:outline-none"
							>
								<option value="">System Default Printer</option>
								{#each systemPrinters as p (p.name)}
									<option value={p.name}>
										{p.name}{p.isDefault ? ' (Default)' : ''} · {p.status}
									</option>
								{/each}
							</select>
							<p class="text-label-sm text-on-surface-variant">
								Supports USB, Ethernet, Wi-Fi, and Bluetooth printers installed in OS settings.
							</p>
						</div>

						<div class="space-y-gutter-xs">
							<Label for="settings-paper-format">Default Paper Size</Label>
							<select
								id="settings-paper-format"
								value={printerPrefs.paperFormat}
								onchange={(e) => updatePrinter('paperFormat', e.currentTarget.value as PrintPaperFormat)}
								class="flex h-10 w-full rounded-sm border border-outline-variant bg-surface px-gutter-sm text-body-md text-on-surface focus:border-primary focus:outline-none"
							>
								{#each PAPER_FORMAT_OPTIONS as opt (opt.id)}
									<option value={opt.id}>{opt.label}</option>
								{/each}
							</select>
							<p class="text-label-sm text-on-surface-variant">
								{PAPER_FORMAT_OPTIONS.find((o) => o.id === printerPrefs.paperFormat)?.description}
							</p>
						</div>

						<div class="space-y-gutter-xs">
							<Label for="settings-printer-copies">Copies per Print</Label>
							<select
								id="settings-printer-copies"
								value={printerPrefs.copies}
								onchange={(e) => updatePrinter('copies', Number(e.currentTarget.value))}
								class="tabular-mono flex h-10 w-full rounded-sm border border-outline-variant bg-surface px-gutter-sm text-mono-md text-on-surface focus:border-primary focus:outline-none"
							>
								{#each [1, 2, 3, 4, 5] as n (n)}
									<option value={n}>{n} {n === 1 ? 'copy' : 'copies'}</option>
								{/each}
							</select>
						</div>

						<div class="space-y-gutter-xs">
							<Label for="settings-printer-footer">Custom Receipt / Bill Footer Note</Label>
							<Input
								id="settings-printer-footer"
								class="rounded-sm"
								maxlength={200}
								placeholder="e.g., Goods once sold will not be taken back."
								value={printerPrefs.footerNote}
								onchange={(e) => updatePrinter('footerNote', e.currentTarget.value)}
							/>
						</div>
					</div>

					<div class="flex flex-wrap items-center gap-gutter-sm pt-gutter-xs">
						<Button
							type="button"
							size="sm"
							variant={printerPrefs.autoPrintOnSave ? 'default' : 'outline'}
							aria-pressed={printerPrefs.autoPrintOnSave}
							class="rounded-sm"
							onclick={() => updatePrinter('autoPrintOnSave', !printerPrefs.autoPrintOnSave)}
						>
							Auto-print after saving invoice (F9)
						</Button>
						<Button
							type="button"
							size="sm"
							variant={printerPrefs.directThermalPrint ? 'default' : 'outline'}
							aria-pressed={printerPrefs.directThermalPrint}
							class="rounded-sm"
							onclick={() => updatePrinter('directThermalPrint', !printerPrefs.directThermalPrint)}
						>
							Direct ESC/POS thermal print (skip dialog)
						</Button>
						<Button
							type="button"
							size="sm"
							variant={printerPrefs.cutPaper ? 'default' : 'outline'}
							aria-pressed={printerPrefs.cutPaper}
							class="rounded-sm"
							onclick={() => updatePrinter('cutPaper', !printerPrefs.cutPaper)}
						>
							Auto-cut thermal roll paper
						</Button>
					</div>
				</section>
			</div>
		{/if}

		<!-- Mobile Sticky Save Bar -->
		<div class="fixed inset-x-0 bottom-0 z-30 border-t border-outline-variant bg-surface p-gutter-md sm:hidden">
			<Button class="min-h-11 w-full rounded-sm" disabled={saving || loading} onclick={handleSave}>
				<Save />
				{saving ? t(general.language, 'settings.saving') : t(general.language, 'settings.save')}
			</Button>
		</div>
	</div>
</AppShell>
