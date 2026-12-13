import type { AppLanguage } from '../features/settings/preferences';

export type I18nKey =
	| 'nav.dashboard'
	| 'nav.billing'
	| 'nav.inventory'
	| 'nav.stockSkus'
	| 'nav.importFile'
	| 'nav.creditors'
	| 'nav.debtors'
	| 'nav.reports'
	| 'nav.agent'
	| 'nav.settings'
	| 'nav.general'
	| 'nav.taxGst'
	| 'nav.alerts'
	| 'nav.collapseRail'
	| 'topbar.searchPlaceholder'
	| 'topbar.counter'
	| 'topbar.synced'
	| 'topbar.safeMode'
	| 'topbar.signOut'
	| 'topbar.products'
	| 'topbar.invoices'
	| 'topbar.screens'
	| 'topbar.noMatches'
	| 'auth.signInTitle'
	| 'auth.signInSubtitle'
	| 'auth.mobileLabel'
	| 'auth.mobilePlaceholder'
	| 'auth.otpLabel'
	| 'auth.otpPlaceholder'
	| 'auth.safeModeHint'
	| 'auth.signInBtn'
	| 'auth.verifying'
	| 'auth.enterBoth'
	| 'common.loading'
	| 'common.retry'
	| 'common.cancel'
	| 'common.save'
	| 'common.close'
	| 'common.previous'
	| 'common.next'
	| 'common.all'
	| 'common.low'
	| 'common.out'
	| 'common.inStock'
	| 'common.outOfStock'
	| 'common.status'
	| 'common.action'
	| 'common.date'
	| 'common.qty'
	| 'common.total'
	| 'common.subtotal'
	| 'common.tax'
	| 'common.comingSoon'
	| 'common.openInventory'
	| 'common.previewMode'
	| 'dashboard.title'
	| 'dashboard.workspace'
	| 'dashboard.todaysSales'
	| 'dashboard.bills'
	| 'dashboard.totalPosted'
	| 'dashboard.lowStock'
	| 'dashboard.reviewReorder'
	| 'dashboard.debtorsCredit'
	| 'dashboard.ledgerSynced'
	| 'dashboard.openDebtors'
	| 'dashboard.debtorsNote'
	| 'dashboard.recentActivity'
	| 'dashboard.recentSubtitle'
	| 'dashboard.time'
	| 'dashboard.type'
	| 'dashboard.party'
	| 'dashboard.amount'
	| 'dashboard.loadingActivity'
	| 'dashboard.noInvoices'
	| 'dashboard.openInCounter'
	| 'dashboard.invoice'
	| 'dashboard.reversal'
	| 'dashboard.reversed'
	| 'dashboard.reversalEntry'
	| 'billing.title'
	| 'billing.new'
	| 'billing.addItem'
	| 'billing.saveInvoice'
	| 'billing.saving'
	| 'billing.customerName'
	| 'billing.customerPlaceholder'
	| 'billing.existingCustomer'
	| 'billing.newCustomer'
	| 'billing.newCustomerDiffPhone'
	| 'billing.walkIn'
	| 'billing.phoneNumber'
	| 'billing.phonePlaceholder'
	| 'billing.noPhone'
	| 'billing.terms'
	| 'billing.immediateCash'
	| 'billing.invoiceDate'
	| 'billing.addLineItem'
	| 'billing.f2Hint'
	| 'billing.scanPlaceholder'
	| 'billing.product'
	| 'billing.unitPrice'
	| 'billing.gst'
	| 'billing.lineTotal'
	| 'billing.emptyCart'
	| 'billing.recentInvoices'
	| 'billing.customer'
	| 'billing.noInvoicesPosted'
	| 'billing.reverse'
	| 'billing.reversing'
	| 'billing.undo'
	| 'billing.nonGst'
	| 'billing.holdBill'
	| 'billing.heldBills'
	| 'billing.items'
	| 'billing.billHeldNotice'
	| 'billing.nothingToHold'
	| 'ai.incompatibleTitle'
	| 'ai.incompatibleDetail'
	| 'ai.upgradeNeededTitle'
	| 'ai.upgradeSuggestions'
	| 'ai.ramLacking'
	| 'ai.diskLacking'
	| 'ai.ollamaLacking'
	| 'inventory.title'
	| 'inventory.subtitle'
	| 'inventory.addProduct'
	| 'inventory.importFile'
	| 'inventory.filterPlaceholder'
	| 'inventory.filters'
	| 'inventory.noProducts'
	| 'inventory.noProductsHint'
	| 'inventory.noMatching'
	| 'inventory.clearFilters'
	| 'inventory.productSku'
	| 'inventory.stock'
	| 'inventory.reorder'
	| 'inventory.adjustStock'
	| 'inventory.stockIn'
	| 'inventory.stockOut'
	| 'inventory.unitPrice'
	| 'inventory.stockOnHand'
	| 'inventory.restockLevel'
	| 'inventory.gstSlab'
	| 'inventory.stockValue'
	| 'inventory.movementHistory'
	| 'inventory.reference'
	| 'inventory.typeReason'
	| 'inventory.balance'
	| 'inventory.loadingMovements'
	| 'inventory.selectProduct'
	| 'inventory.selectProductHint'
	| 'import.title'
	| 'import.subtitle'
	| 'import.mapColumns'
	| 'import.hideMapper'
	| 'import.dropTitle'
	| 'import.dropHint'
	| 'import.supplierDetails'
	| 'import.creditorSupplier'
	| 'import.billRef'
	| 'import.billDate'
	| 'import.schemaTitle'
	| 'import.schemaSubtitle'
	| 'import.reviewTitle'
	| 'import.reviewSubtitle'
	| 'import.productNameSku'
	| 'import.category'
	| 'import.unitCost'
	| 'import.sellPrice'
	| 'import.dbMatch'
	| 'import.matchedSku'
	| 'import.newSku'
	| 'import.needsReview'
	| 'import.emptyTable'
	| 'import.commitBtn'
	| 'import.committing'
	| 'agent.title'
	| 'agent.subtitle'
	| 'agent.sandboxBadge'
	| 'agent.dragTitle'
	| 'agent.quickPlaceholder'
	| 'agent.askBtn'
	| 'agent.answer'
	| 'agent.runBtn'
	| 'agent.inputPlaceholder'
	| 'agent.emptyHint'
	| 'agent.pinnedTitle'
	| 'agent.pinBtn'
	| 'agent.pinnedBtn'
	| 'agent.unpinBtn'
	| 'agent.evalChecks'
	| 'agent.generatedSql'
	| 'agent.offlineError'
	| 'agent.aiDisabledNotice'
	| 'agent.openSettingsGeneral'
	| 'status.inventoryReady'
	| 'status.inventoryReadyDesc'
	| 'status.creditorsDesc'
	| 'status.debtorsDesc'
	| 'status.reportsDesc'
	| 'status.partiesDesc'
	| 'settings.title'
	| 'settings.subtitle'
	| 'settings.save'
	| 'settings.saving'
	| 'settings.appearanceTitle'
	| 'settings.language'
	| 'settings.fontFamily'
	| 'settings.fontSize'
	| 'settings.density'
	| 'settings.comfortable'
	| 'settings.compact'
	| 'settings.storeProfile'
	| 'settings.shopName'
	| 'settings.homeState'
	| 'settings.localAiTitle'
	| 'settings.usersOtpTitle'
	| 'settings.alertsTitle'
	| 'settings.alertsSubtitle'
	| 'settings.pushTitle'
	| 'settings.emailTitle'
	| 'settings.telegramTitle';

const EN: Record<I18nKey, string> = {
	'nav.dashboard': 'Dashboard',
	'nav.billing': 'Billing',
	'nav.inventory': 'Inventory',
	'nav.stockSkus': 'Stock & SKUs',
	'nav.importFile': 'Import Bill / File',
	'nav.creditors': 'Creditors',
	'nav.debtors': 'Debtors',
	'nav.reports': 'Reports',
	'nav.agent': 'Agent',
	'nav.settings': 'Settings',
	'nav.general': 'General',
	'nav.taxGst': 'Tax & GST',
	'nav.alerts': 'Alerts',
	'nav.collapseRail': 'Collapse rail',
	'topbar.searchPlaceholder': 'Search products, invoices, or screens… (Ctrl+K)',
	'topbar.counter': 'Counter',
	'topbar.synced': 'Synced',
	'topbar.safeMode': 'Safe Mode · Entry Only',
	'topbar.signOut': 'Sign out',
	'topbar.products': 'Products',
	'topbar.invoices': 'Invoices',
	'topbar.screens': 'Screens',
	'topbar.noMatches': 'No matches found.',
	'auth.signInTitle': 'Sign in',
	'auth.signInSubtitle': 'Mobile number + Admin OTP (or Default Safe-Mode OTP for data entry only)',
	'auth.mobileLabel': 'Mobile Number',
	'auth.mobilePlaceholder': 'Enter registered mobile number',
	'auth.otpLabel': 'OTP',
	'auth.otpPlaceholder': 'Admin OTP or Default Safe-Mode OTP',
	'auth.safeModeHint': 'Safe-Mode OTP allows billing & stock entry while blocking deletions and reversals.',
	'auth.signInBtn': 'Sign In',
	'auth.verifying': 'Verifying…',
	'auth.enterBoth': 'Enter both mobile number and OTP.',
	'common.loading': 'Loading…',
	'common.retry': 'Retry',
	'common.cancel': 'Cancel',
	'common.save': 'Save',
	'common.close': 'Close',
	'common.previous': 'Previous',
	'common.next': 'Next',
	'common.all': 'All',
	'common.low': 'Low',
	'common.out': 'Out',
	'common.inStock': 'In Stock',
	'common.outOfStock': 'Out of stock',
	'common.status': 'Status',
	'common.action': 'Action',
	'common.date': 'Date',
	'common.qty': 'Qty',
	'common.total': 'Total',
	'common.subtotal': 'Subtotal',
	'common.tax': 'Tax',
	'common.comingSoon': 'Coming soon',
	'common.openInventory': 'Open Inventory',
	'common.previewMode': 'Preview mode: open the desktop app to view live SQLite store data.',
	'dashboard.title': 'Dashboard',
	'dashboard.workspace': 'Local Workspace',
	'dashboard.todaysSales': "Today's Sales",
	'dashboard.bills': 'bills',
	'dashboard.totalPosted': 'Total posted',
	'dashboard.lowStock': 'Low Stock',
	'dashboard.reviewReorder': 'Review reorder list',
	'dashboard.debtorsCredit': 'Debtors & Credit',
	'dashboard.ledgerSynced': 'Ledger synced',
	'dashboard.openDebtors': 'Open Debtors',
	'dashboard.debtorsNote': 'Customer credit balances and 30-day overdue alerts will appear here as credit terms are recorded.',
	'dashboard.recentActivity': 'Recent Activity',
	'dashboard.recentSubtitle': 'Latest invoices — click any row to inspect tax breakdown and quick actions',
	'dashboard.time': 'Time',
	'dashboard.type': 'Type',
	'dashboard.party': 'Party',
	'dashboard.amount': 'Amount',
	'dashboard.loadingActivity': 'Loading activity…',
	'dashboard.noInvoices': 'No invoices yet. Press Ctrl+B or click Counter to create your first sale.',
	'dashboard.openInCounter': 'Open in Counter',
	'dashboard.invoice': 'Invoice',
	'dashboard.reversal': 'Reversal',
	'dashboard.reversed': 'Reversed',
	'dashboard.reversalEntry': 'Reversal Entry',
	'billing.title': 'Billing Counter',
	'billing.new': 'NEW',
	'billing.addItem': 'Add item',
	'billing.saveInvoice': 'Save Invoice',
	'billing.saving': 'Saving…',
	'billing.customerName': 'Customer Name',
	'billing.customerPlaceholder': 'Type or select customer name…',
	'billing.existingCustomer': 'Existing customer',
	'billing.newCustomer': 'New customer',
	'billing.newCustomerDiffPhone': 'New customer (different phone)',
	'billing.walkIn': 'Walk-in customer',
	'billing.phoneNumber': 'Phone Number',
	'billing.phonePlaceholder': 'Type or select phone number…',
	'billing.noPhone': 'No phone',
	'billing.terms': 'Terms',
	'billing.immediateCash': 'Immediate / Cash',
	'billing.invoiceDate': 'Invoice Date',
	'billing.addLineItem': 'Add line item',
	'billing.f2Hint': 'Press F2 to focus · Enter to add',
	'billing.scanPlaceholder': 'Scan barcode or type product name / SKU…',
	'billing.product': 'Product',
	'billing.unitPrice': 'Unit Price',
	'billing.gst': 'GST',
	'billing.lineTotal': 'Line Total',
	'billing.emptyCart': 'Scan a barcode or press F2 to add your first line item.',
	'billing.recentInvoices': 'Recent Invoices',
	'billing.customer': 'Customer',
	'billing.noInvoicesPosted': 'No invoices posted yet.',
	'billing.reverse': 'Reverse',
	'billing.reversing': 'Reversing…',
	'billing.undo': 'Undo',
	'billing.nonGst': 'Non-GST',
	'billing.holdBill': 'Hold Bill',
	'billing.heldBills': 'Held / Parallel Bills',
	'billing.items': 'items',
	'billing.billHeldNotice': 'Bill put on hold — ready for next customer.',
	'billing.nothingToHold': 'Add a customer or item before holding a bill.',
	'ai.incompatibleTitle': 'Local AI is not compatible with this system',
	'ai.incompatibleDetail': 'This device does not support local LLM execution (requires a 64-bit desktop OS with at least 6 GB RAM and 3 GB free disk space). Built-in offline Agent queries still work normally.',
	'ai.upgradeNeededTitle': 'System upgrade needed for Local AI',
	'ai.upgradeSuggestions': 'What is lacking to run Local AI smoothly:',
	'ai.ramLacking': 'Upgrade RAM to at least 8 GB (minimum 6 GB required to keep multitasking smooth).',
	'ai.diskLacking': 'Free up at least 3 GB of disk space (5–8 GB recommended for larger models).',
	'ai.ollamaLacking': 'Install Ollama from https://ollama.com/download and re-check.',
	'inventory.title': 'Inventory',
	'inventory.subtitle': 'Catalog, stock levels, and movement history',
	'inventory.addProduct': 'Add Product',
	'inventory.importFile': 'Import Bill / File',
	'inventory.filterPlaceholder': 'Filter by name or SKU… (/)',
	'inventory.filters': 'Filters',
	'inventory.noProducts': 'No products yet',
	'inventory.noProductsHint': 'Add your first SKU to start tracking stock and billing.',
	'inventory.noMatching': 'No matching products',
	'inventory.clearFilters': 'Clear filters',
	'inventory.productSku': 'Product / SKU',
	'inventory.stock': 'Stock',
	'inventory.reorder': 'Reorder',
	'inventory.adjustStock': 'Adjust stock →',
	'inventory.stockIn': 'Stock In',
	'inventory.stockOut': 'Stock Out',
	'inventory.unitPrice': 'Unit Price (₹)',
	'inventory.stockOnHand': 'Stock on Hand',
	'inventory.restockLevel': 'Re-stock Alert Level',
	'inventory.gstSlab': 'GST Slab',
	'inventory.stockValue': 'Stock Value (Est.)',
	'inventory.movementHistory': 'Stock Movement History',
	'inventory.reference': 'Reference',
	'inventory.typeReason': 'Type / Reason',
	'inventory.balance': 'Balance',
	'inventory.loadingMovements': 'Loading stock movements…',
	'inventory.selectProduct': 'Select a product to inspect',
	'inventory.selectProductHint': 'Click any SKU on the left to view pricing, GST slab, stock value, and quick adjustments.',
	'import.title': 'Import Inventory from Bill or File',
	'import.subtitle': 'Upload your Excel (.xlsx) or CSV in your own format — we detect columns, clean data, and cross-check Total rows automatically.',
	'import.mapColumns': 'Map Excel Columns',
	'import.hideMapper': 'Hide Column Mapper',
	'import.dropTitle': 'Drop supplier bill, Excel (.xlsx), or CSV here',
	'import.dropHint': 'Supports .xlsx, .csv · Max 10 MB',
	'import.supplierDetails': 'Supplier Bill Details',
	'import.creditorSupplier': 'Creditor / Supplier',
	'import.billRef': 'Bill / PO Reference',
	'import.billDate': 'Bill Date',
	'import.schemaTitle': 'Detected Spreadsheet Structure → Database Mapping',
	'import.schemaSubtitle': 'We read your Excel headers automatically. Adjust any mapping below to re-clean and re-verify immediately.',
	'import.reviewTitle': 'Extracted Products Review',
	'import.reviewSubtitle': 'Edit any name, qty, cost, or selling price inline — click a row chevron to inspect raw spreadsheet data.',
	'import.productNameSku': 'Product Name & SKU',
	'import.category': 'Category',
	'import.unitCost': 'Unit Cost',
	'import.sellPrice': 'Sell Price',
	'import.dbMatch': 'DB Match',
	'import.matchedSku': 'Matched SKU',
	'import.newSku': 'New SKU',
	'import.needsReview': 'Needs Review',
	'import.emptyTable': 'Upload an Excel (.xlsx) or CSV file above to inspect and clean items before committing.',
	'import.commitBtn': 'Commit to Inventory',
	'import.committing': 'Committing…',
	'agent.title': 'Agent & Custom Dashboards',
	'agent.subtitle': 'Ask in Tamil or English (follows your Settings language), inspect read-only SQL & internal eval checks, and pin widgets.',
	'agent.sandboxBadge': 'Read-Only Sandbox + Self-Eval',
	'agent.dragTitle': 'Agent · Drag to float',
	'agent.quickPlaceholder': 'Ask about sales, stock, or dues…',
	'agent.askBtn': 'Ask',
	'agent.answer': 'Answer',
	'agent.runBtn': 'Run',
	'agent.inputPlaceholder': 'e.g., How much stock do we have? or இன்று மொத்த விற்பனை?',
	'agent.emptyHint': 'Pick a quick prompt above or type any question about stock, sales, or bills — every answer runs an internal self-eval against SQLite ground truth.',
	'agent.pinnedTitle': 'Pinned Dashboard Widgets',
	'agent.pinBtn': 'Pin Result to Dashboard',
	'agent.pinnedBtn': 'Pinned to Dashboard',
	'agent.unpinBtn': 'Unpin',
	'agent.evalChecks': 'Internal Eval Checks',
	'agent.generatedSql': 'Generated SQL (Read-Only)',
	'agent.offlineError': 'Could not read local SQLite database. Open the desktop app and sign in to run live queries.',
	'agent.aiDisabledNotice': 'Floating Local AI button is currently disabled in Settings → General to save RAM. You can still run instant offline queries here or enable it in Settings.',
	'agent.openSettingsGeneral': 'Open Settings → General',
	'status.inventoryReady': 'Inventory is ready for workflow testing',
	'status.inventoryReadyDesc': 'Product creation, catalog search, and stock adjustments are available in the current build. This module\'s own workflows are not implemented yet.',
	'status.creditorsDesc': 'Supplier accounts payable, purchase bills, ledger running balances, and supplier payment recording.',
	'status.debtorsDesc': 'Customer accounts receivable, overdue tracking, ledger running balances, and payment receipts.',
	'status.reportsDesc': 'Sales, stock, and outstanding-balance reports are not wired in this build.',
	'status.partiesDesc': 'Customer, supplier, creditor, and debtor workflows are not part of the current Inventory implementation.',
	'settings.title': 'Settings',
	'settings.subtitle': 'Manage general preferences, GST tax rates, and notification channels.',
	'settings.save': 'Save Settings (Ctrl+S)',
	'settings.saving': 'Saving…',
	'settings.appearanceTitle': 'Appearance, Font & Language',
	'settings.language': 'Language',
	'settings.fontFamily': 'Font Family',
	'settings.fontSize': 'Font Size',
	'settings.density': 'Layout Density',
	'settings.comfortable': 'Comfortable',
	'settings.compact': 'Compact Counter',
	'settings.storeProfile': 'Store Profile',
	'settings.shopName': 'Shop / Business Name',
	'settings.homeState': 'Your State',
	'settings.localAiTitle': 'Local AI Assistant (Ollama)',
	'settings.usersOtpTitle': 'Users & Admin OTP Access',
	'settings.alertsTitle': 'Alerts & Notifications',
	'settings.alertsSubtitle': 'Configure desktop/mobile push notifications, email alerts, and Telegram bot updates.',
	'settings.pushTitle': 'Push Notifications',
	'settings.emailTitle': 'Email Alerts (SMTP)',
	'settings.telegramTitle': 'Telegram Bot Alerts'
};

const TA: Record<I18nKey, string> = {
	'nav.dashboard': 'முகப்பு',
	'nav.billing': 'பில்லிங்',
	'nav.inventory': 'சரக்கு',
	'nav.stockSkus': 'இருப்பு & SKU',
	'nav.importFile': 'பில் / கோப்பு இறக்குமதி',
	'nav.creditors': 'கடன் கொடுத்தோர்',
	'nav.debtors': 'கடன் பெற்றோர்',
	'nav.reports': 'அறிக்கைகள்',
	'nav.agent': 'உதவியாளர்',
	'nav.settings': 'அமைப்புகள்',
	'nav.general': 'பொது',
	'nav.taxGst': 'வரி & GST',
	'nav.alerts': 'அறிவிப்புகள்',
	'nav.collapseRail': 'பட்டியை சுருக்கு',
	'topbar.searchPlaceholder': 'பொருட்கள், பில்கள் அல்லது பக்கங்களைத் தேடு… (Ctrl+K)',
	'topbar.counter': 'பில் கவுண்டர்',
	'topbar.synced': 'இணைக்கப்பட்டது',
	'topbar.safeMode': 'பாதுகாப்பு நிலை · பதிவு மட்டும்',
	'topbar.signOut': 'வெளியேறு',
	'topbar.products': 'பொருட்கள்',
	'topbar.invoices': 'பில்கள்',
	'topbar.screens': 'பக்கங்கள்',
	'topbar.noMatches': 'பொருந்தும் முடிவுகள் இல்லை.',
	'auth.signInTitle': 'உள்நுழைக',
	'auth.signInSubtitle': 'கைபேசி எண் + நிர்வாக OTP (அல்லது பதிவுக்கான பாதுகாப்பு OTP)',
	'auth.mobileLabel': 'கைபேசி எண்',
	'auth.mobilePlaceholder': 'பதிவு செய்த கைபேசி எண்ணை உள்ளிடவும்',
	'auth.otpLabel': 'OTP குறியீடு',
	'auth.otpPlaceholder': 'நிர்வாக OTP அல்லது பாதுகாப்பு OTP',
	'auth.safeModeHint': 'பாதுகாப்பு OTP பில் மற்றும் சரக்கு பதிவை அனுமதிக்கும்; நீக்கம் மற்றும் ரத்தைத் தடுக்கும்.',
	'auth.signInBtn': 'உள்நுழை',
	'auth.verifying': 'சரிபார்க்கிறது…',
	'auth.enterBoth': 'கைபேசி எண் மற்றும் OTP இரண்டையும் உள்ளிடவும்.',
	'common.loading': 'ஏற்றுகிறது…',
	'common.retry': 'மீண்டும் முயற்சி',
	'common.cancel': 'ரத்து செய்',
	'common.save': 'சேமி',
	'common.close': 'மூடு',
	'common.previous': 'முந்தைய',
	'common.next': 'அடுத்த',
	'common.all': 'அனைத்தும்',
	'common.low': 'குறைவு',
	'common.out': 'இல்லை',
	'common.inStock': 'இருப்பு உள்ளது',
	'common.outOfStock': 'இருப்பு இல்லை',
	'common.status': 'நிலை',
	'common.action': 'செயல்',
	'common.date': 'தேதி',
	'common.qty': 'அளவு',
	'common.total': 'மொத்தம்',
	'common.subtotal': 'கூட்டுத்தொகை',
	'common.tax': 'வரி',
	'common.comingSoon': 'விரைவில்',
	'common.openInventory': 'சரக்கு பக்கத்தைத் திற',
	'common.previewMode': 'முன்னோட்ட நிலை: நேரடி SQLite தரவைக் காண டெஸ்க்டாப் செயலியைத் திறக்கவும்.',
	'dashboard.title': 'முகப்பு',
	'dashboard.workspace': 'உள்ளூர் பணியிடம்',
	'dashboard.todaysSales': 'இன்றைய விற்பனை',
	'dashboard.bills': 'பில்கள்',
	'dashboard.totalPosted': 'மொத்த விற்பனை',
	'dashboard.lowStock': 'குறைந்த இருப்பு',
	'dashboard.reviewReorder': 'மறு-ஆர்டர் பட்டியலைப் பார்',
	'dashboard.debtorsCredit': 'கடன் பெற்றோர் & பாக்கி',
	'dashboard.ledgerSynced': 'கணக்கு இணைக்கப்பட்டது',
	'dashboard.openDebtors': 'கடன் பெற்றோரைத் திற',
	'dashboard.debtorsNote': 'வாடிக்கையாளர் கடன் பாக்கிகள் மற்றும் 30 நாள் நிலுவை அறிவிப்புகள் இங்கே காட்டப்படும்.',
	'dashboard.recentActivity': 'சமீபத்திய செயல்பாடுகள்',
	'dashboard.recentSubtitle': 'சமீபத்திய பில்கள் — வரி விவரங்களைக் காண எந்த வரிசையையும் கிளிக் செய்யவும்',
	'dashboard.time': 'நேரம்',
	'dashboard.type': 'வகை',
	'dashboard.party': 'வாடிக்கையாளர்',
	'dashboard.amount': 'தொகை',
	'dashboard.loadingActivity': 'செயல்பாடுகள் ஏற்றுகிறது…',
	'dashboard.noInvoices': 'பில்கள் இன்னும் இல்லை. முதல் பில்லை உருவாக்க Ctrl+B அழுத்தவும் அல்லது பில் கவுண்டரைத் திறக்கவும்.',
	'dashboard.openInCounter': 'கவுண்டரில் திற',
	'dashboard.invoice': 'பில்',
	'dashboard.reversal': 'ரத்து',
	'dashboard.reversed': 'ரத்து செய்யப்பட்டது',
	'dashboard.reversalEntry': 'ரத்து பதிவு',
	'billing.title': 'பில்லிங் கவுண்டர்',
	'billing.new': 'புதியது',
	'billing.addItem': 'பொருள் சேர்',
	'billing.saveInvoice': 'பில் சேமி',
	'billing.saving': 'சேமிக்கிறது…',
	'billing.customerName': 'வாடிக்கையாளர் பெயர்',
	'billing.customerPlaceholder': 'வாடிக்கையாளர் பெயரை தட்டச்சு அல்லது தேர்வு செய்…',
	'billing.existingCustomer': 'பழைய வாடிக்கையாளர்',
	'billing.newCustomer': 'புதிய வாடிக்கையாளர்',
	'billing.newCustomerDiffPhone': 'புதிய வாடிக்கையாளர் (வேறு எண்)',
	'billing.walkIn': 'நேரடி வாடிக்கையாளர்',
	'billing.phoneNumber': 'கைபேசி எண்',
	'billing.phonePlaceholder': 'கைபேசி எண்ணை தட்டச்சு அல்லது தேர்வு செய்…',
	'billing.noPhone': 'எண் இல்லை',
	'billing.terms': 'கட்டண முறை',
	'billing.immediateCash': 'உடனடி / ரொக்கம்',
	'billing.invoiceDate': 'பில் தேதி',
	'billing.addLineItem': 'பொருள் சேர்',
	'billing.f2Hint': 'F2 அழுத்தி தேடு · Enter சேர்',
	'billing.scanPlaceholder': 'பார்கோடு ஸ்கேன் செய் அல்லது பொருள் / SKU தேடு…',
	'billing.product': 'பொருள்',
	'billing.unitPrice': 'விலை',
	'billing.gst': 'GST',
	'billing.lineTotal': 'மொத்தம்',
	'billing.emptyCart': 'முதல் பொருளைச் சேர்க்க பார்கோடு ஸ்கேன் செய்யவும் அல்லது F2 அழுத்தவும்.',
	'billing.recentInvoices': 'சமீபத்திய பில்கள்',
	'billing.customer': 'வாடிக்கையாளர்',
	'billing.noInvoicesPosted': 'பில்கள் இன்னும் பதிவு செய்யப்படவில்லை.',
	'billing.reverse': 'ரத்து செய்',
	'billing.reversing': 'ரத்து செய்கிறது…',
	'billing.undo': 'மீட்டெடு',
	'billing.nonGst': 'GST இல்லை',
	'billing.holdBill': 'பில் நிறுத்து',
	'billing.heldBills': 'நிறுத்திவைத்த பில்கள்',
	'billing.items': 'பொருட்கள்',
	'billing.billHeldNotice': 'பில் நிறுத்தி வைக்கப்பட்டது — அடுத்த வாடிக்கையாளருக்குத் தயார்.',
	'billing.nothingToHold': 'பில்லை நிறுத்த முதலில் வாடிக்கையாளர் அல்லது பொருளைச் சேர்க்கவும்.',
	'ai.incompatibleTitle': 'இந்த சாதனத்தில் உள்ளூர் AI அம்சம் இயங்காது',
	'ai.incompatibleDetail': 'இந்த சாதனம் உள்ளூர் LLM இயக்கத்திற்குப் பொருந்தாது (குறைந்தது 6 GB RAM மற்றும் 3 GB காலியிடம் கொண்ட டெஸ்க்டாப் தேவை). உள்ளக ஆஃப்லைன் உதவியாளர் வழக்கம் போல் செயல்படும்.',
	'ai.upgradeNeededTitle': 'உள்ளூர் AI பயன்படுத்த மேம்பாடு தேவை',
	'ai.upgradeSuggestions': 'குறைபாடுகள் & பரிந்துரைகள்:',
	'ai.ramLacking': 'RAM-ஐ குறைந்தது 8 GB ஆக மேம்படுத்தவும் (குறைந்தபட்சம் 6 GB தேவை).',
	'ai.diskLacking': 'குறைந்தது 3 GB வட்டு இடத்தைக் காலி செய்யவும் (5–8 GB பரிந்துரைக்கப்படுகிறது).',
	'ai.ollamaLacking': 'https://ollama.com/download இலிருந்து Ollama நிறுவி மீண்டும் சரிபார்க்கவும்.',
	'inventory.title': 'சரக்கு இருப்பு',
	'inventory.subtitle': 'பொருள் பட்டியல், இருப்பு அளவுகள் மற்றும் நகர்வு வரலாறு',
	'inventory.addProduct': 'பொருள் சேர்',
	'inventory.importFile': 'பில் / கோப்பு இறக்குமதி',
	'inventory.filterPlaceholder': 'பெயர் அல்லது SKU தேடு… (/)',
	'inventory.filters': 'வடிகட்டி',
	'inventory.noProducts': 'பொருட்கள் இன்னும் இல்லை',
	'inventory.noProductsHint': 'இருப்பு மற்றும் பில்லிங்கைத் தொடங்க முதல் SKU-ஐ சேர்க்கவும்.',
	'inventory.noMatching': 'பொருந்தும் பொருட்கள் இல்லை',
	'inventory.clearFilters': 'வடிகட்டியை நீக்கு',
	'inventory.productSku': 'பொருள் / SKU',
	'inventory.stock': 'இருப்பு',
	'inventory.reorder': 'மறு-ஆர்டர்',
	'inventory.adjustStock': 'இருப்பை மாற்று →',
	'inventory.stockIn': 'சரக்கு வரவு',
	'inventory.stockOut': 'சரக்கு வெளியேற்றம்',
	'inventory.unitPrice': 'விற்பனை விலை (₹)',
	'inventory.stockOnHand': 'கையிருப்பு',
	'inventory.restockLevel': 'மறு-இருப்பு எச்சரிக்கை அளவு',
	'inventory.gstSlab': 'GST விகிதம்',
	'inventory.stockValue': 'இருப்பு மதிப்பு (மதிப்பீடு)',
	'inventory.movementHistory': 'சரக்கு நகர்வு வரலாறு',
	'inventory.reference': 'குறிப்பு எண்',
	'inventory.typeReason': 'வகை / காரணம்',
	'inventory.balance': 'மீதம்',
	'inventory.loadingMovements': 'சரக்கு நகர்வுகள் ஏற்றுகிறது…',
	'inventory.selectProduct': 'விவரம் காண ஒரு பொருளைத் தேர்ந்தெடுக்கவும்',
	'inventory.selectProductHint': 'விலை, GST, இருப்பு மதிப்பு மற்றும் மாற்றங்களைக் காண இடதுபுறம் உள்ள SKU-ஐ கிளிக் செய்யவும்.',
	'import.title': 'பில் அல்லது கோப்பிலிருந்து சரக்கு இறக்குமதி',
	'import.subtitle': 'உங்கள் Excel (.xlsx) அல்லது CSV கோப்பைப் பதிவேற்றவும் — நெடுவரிசைகளைத் தானாகக் கண்டறிந்து மொத்த வரியைச் சரிபார்க்கும்.',
	'import.mapColumns': 'Excel நெடுவரிசை இணைப்பு',
	'import.hideMapper': 'இணைப்பை மறை',
	'import.dropTitle': 'விநியோகஸ்தர் பில், Excel (.xlsx) அல்லது CSV கோப்பை இங்கே இடவும்',
	'import.dropHint': '.xlsx, .csv ஆதரவு · அதிகபட்சம் 10 MB',
	'import.supplierDetails': 'விநியோகஸ்தர் பில் விவரங்கள்',
	'import.creditorSupplier': 'கடன் கொடுத்தவர் / விநியோகஸ்தர்',
	'import.billRef': 'பில் / PO எண்',
	'import.billDate': 'பில் தேதி',
	'import.schemaTitle': 'கண்டறியப்பட்ட Excel அமைப்பு → தரவுத்தள இணைப்பு',
	'import.schemaSubtitle': 'Excel தலைப்புகள் தானாகப் படிக்கப்பட்டன. தேவையான இணைப்பை மாற்றினால் உடனடியாகச் சரிபார்க்கப்படும்.',
	'import.reviewTitle': 'பிரித்தெடுக்கப்பட்ட பொருட்கள் சரிபார்ப்பு',
	'import.reviewSubtitle': 'பெயர், அளவு, அடக்க விலை அல்லது விற்பனை விலையை நேரடியாகத் திருத்தலாம்.',
	'import.productNameSku': 'பொருள் பெயர் & SKU',
	'import.category': 'வகை',
	'import.unitCost': 'அடக்க விலை',
	'import.sellPrice': 'விற்பனை விலை',
	'import.dbMatch': 'தரவுத்தள பொருத்தம்',
	'import.matchedSku': 'பொருந்திய SKU',
	'import.newSku': 'புதிய SKU',
	'import.needsReview': 'சரிபார்ப்பு தேவை',
	'import.emptyTable': 'பொருட்களைச் சரிபார்க்க மேலே Excel (.xlsx) அல்லது CSV கோப்பைப் பதிவேற்றவும்.',
	'import.commitBtn': 'சரக்கில் சேர்',
	'import.committing': 'சேர்க்கிறது…',
	'agent.title': 'உதவியாளர் & தனிப்பயன் முகப்பு',
	'agent.subtitle': 'தமிழ் அல்லது ஆங்கிலத்தில் கேளுங்கள், SQL & உள்ளக மதிப்பீட்டைப் பாருங்கள்.',
	'agent.sandboxBadge': 'பாதுகாப்பான வாசிப்பு + உள்ளக மதிப்பீடு',
	'agent.dragTitle': 'உதவியாளர் · இழுத்து நகர்த்தலாம்',
	'agent.quickPlaceholder': 'விற்பனை, இருப்பு அல்லது பாக்கி குறித்து கேளுங்கள்…',
	'agent.askBtn': 'கேள்',
	'agent.answer': 'பதில்',
	'agent.runBtn': 'இயக்கு',
	'agent.inputPlaceholder': 'எ.கா., மொத்த இருப்பு எவ்வளவு? அல்லது இன்றைய விற்பனை?',
	'agent.emptyHint': 'மேலே உள்ள விரைவு கேள்வியைத் தேர்ந்தெடுக்கவும் அல்லது இருப்பு, விற்பனை, பில்கள் குறித்து கேளுங்கள்.',
	'agent.pinnedTitle': 'முகப்பில் இணைக்கப்பட்டவை',
	'agent.pinBtn': 'முகப்பில் இணை',
	'agent.pinnedBtn': 'இணைக்கப்பட்டது',
	'agent.unpinBtn': 'நீக்கு',
	'agent.evalChecks': 'உள்ளக மதிப்பீட்டு சோதனைகள்',
	'agent.generatedSql': 'உருவாக்கப்பட்ட SQL (வாசிப்பு மட்டும்)',
	'agent.offlineError': 'உள்ளூர் SQLite தரவுத்தளத்தைப் படிக்க முடியவில்லை. டெஸ்க்டாப் செயலியில் உள்நுழைந்து மீண்டும் முயற்சிக்கவும்.',
	'agent.aiDisabledNotice': 'RAM சேமிக்க அமைப்புகள் → பொது பிரிவில் மிதக்கும் AI பொத்தான் நிறுத்தப்பட்டுள்ளது. இங்கே நேரடியாகக் கேள்விகள் கேட்கலாம்.',
	'agent.openSettingsGeneral': 'அமைப்புகள் → பொது திற',
	'status.inventoryReady': 'சரக்கு மேலாண்மை சோதனைக்குத் தயாராக உள்ளது',
	'status.inventoryReadyDesc': 'பொருள் உருவாக்கம், தேடல் மற்றும் இருப்பு மாற்றங்கள் தற்போது செயல்படுகின்றன. இந்தப் பகுதியின் செயல்பாடுகள் விரைவில் சேர்க்கப்படும்.',
	'status.creditorsDesc': 'விநியோகஸ்தர் செலுத்த வேண்டிய தொகைகள், கொள்முதல் பில்கள் மற்றும் கட்டணப் பதிவுகள்.',
	'status.debtorsDesc': 'வாடிக்கையாளர் வரவேண்டிய தொகைகள், நிலுவை கண்காணிப்பு மற்றும் வசூல் பதிவுகள்.',
	'status.reportsDesc': 'விற்பனை, இருப்பு மற்றும் பாக்கி அறிக்கைகள் விரைவில் இணைக்கப்படும்.',
	'status.partiesDesc': 'வாடிக்கையாளர் மற்றும் விநியோகஸ்தர் கணக்குப் பகுதி விரைவில் சேர்க்கப்படும்.',
	'settings.title': 'அமைப்புகள்',
	'settings.subtitle': 'பொது அமைப்புகள், GST வரி விகிதங்கள் மற்றும் அறிவிப்புகளை நிர்வகிக்கவும்.',
	'settings.save': 'அமைப்புகளை சேமி (Ctrl+S)',
	'settings.saving': 'சேமிக்கிறது…',
	'settings.appearanceTitle': 'தோற்றம், எழுத்துரு & மொழி',
	'settings.language': 'மொழி',
	'settings.fontFamily': 'எழுத்துரு வகை',
	'settings.fontSize': 'எழுத்து அளவு',
	'settings.density': 'திரை இடைவெளி',
	'settings.comfortable': 'வசதியான',
	'settings.compact': 'சுருக்கமான கவுண்டர்',
	'settings.storeProfile': 'கடை விவரங்கள்',
	'settings.shopName': 'கடை / நிறுவனப் பெயர்',
	'settings.homeState': 'உங்கள் மாநிலம்',
	'settings.localAiTitle': 'உள்ளூர் AI உதவியாளர் (Ollama)',
	'settings.usersOtpTitle': 'பயனர்கள் & நிர்வாக OTP அணுகல்',
	'settings.alertsTitle': 'அறிவிப்புகள் & எச்சரிக்கைகள்',
	'settings.alertsSubtitle': 'டெஸ்க்டாப்/மொபைல் அறிவிப்புகள், மின்னஞ்சல் மற்றும் டெலிகிராம் அறிவிப்புகளை அமைக்கவும்.',
	'settings.pushTitle': 'உடனடி அறிவிப்புகள் (Push)',
	'settings.emailTitle': 'மின்னஞ்சல் அறிவிப்புகள் (SMTP)',
	'settings.telegramTitle': 'டெலிகிராம் அறிவிப்புகள்'
};

export function t(lang: AppLanguage, key: I18nKey): string {
	if (lang === 'ta') return TA[key];
	if (lang === 'en-ta') {
		const en = EN[key];
		const ta = TA[key];
		return ta.includes(en) ? ta : `${en} · ${ta}`;
	}
	return EN[key];
}

export function navLabel(lang: AppLanguage, id: string, fallback: string): string {
	const map: Record<string, I18nKey> = {
		dashboard: 'nav.dashboard',
		billing: 'nav.billing',
		inventory: 'nav.inventory',
		creditors: 'nav.creditors',
		debtors: 'nav.debtors',
		reports: 'nav.reports',
		agent: 'nav.agent',
		settings: 'nav.settings',
		'Stock & SKUs': 'nav.stockSkus',
		'Import Bill / File': 'nav.importFile',
		General: 'nav.general',
		'Tax & GST': 'nav.taxGst',
		Alerts: 'nav.alerts'
	};
	const key = map[id];
	return key ? t(lang, key) : fallback;
}
