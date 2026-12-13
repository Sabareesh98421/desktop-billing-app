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
	| 'settings.title'
	| 'settings.subtitle'
	| 'settings.save'
	| 'settings.appearanceTitle'
	| 'settings.language'
	| 'settings.fontFamily'
	| 'settings.fontSize'
	| 'settings.density'
	| 'settings.storeProfile'
	| 'settings.shopName'
	| 'settings.homeState'
	| 'settings.localAiTitle'
	| 'settings.usersOtpTitle'
	| 'dashboard.title'
	| 'dashboard.todaysSales'
	| 'dashboard.lowStock'
	| 'dashboard.recentActivity'
	| 'inventory.title'
	| 'inventory.addProduct'
	| 'inventory.importFile'
	| 'billing.title'
	| 'billing.customerName'
	| 'billing.phoneNumber'
	| 'billing.addLineItem'
	| 'billing.saveInvoice';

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
	'settings.title': 'Settings',
	'settings.subtitle': 'Manage general preferences, GST tax rates, and notification channels.',
	'settings.save': 'Save Settings (Ctrl+S)',
	'settings.appearanceTitle': 'Appearance, Font & Language',
	'settings.language': 'Language',
	'settings.fontFamily': 'Font Family',
	'settings.fontSize': 'Font Size',
	'settings.density': 'Layout Density',
	'settings.storeProfile': 'Store Profile',
	'settings.shopName': 'Shop / Business Name',
	'settings.homeState': 'Your State',
	'settings.localAiTitle': 'Local AI Assistant (Ollama)',
	'settings.usersOtpTitle': 'Users & Admin OTP Access',
	'dashboard.title': 'Dashboard',
	'dashboard.todaysSales': "Today's Sales",
	'dashboard.lowStock': 'Low Stock',
	'dashboard.recentActivity': 'Recent Activity',
	'inventory.title': 'Inventory',
	'inventory.addProduct': 'Add Product',
	'inventory.importFile': 'Import Bill / File',
	'billing.title': 'Billing Counter',
	'billing.customerName': 'Customer Name',
	'billing.phoneNumber': 'Phone Number',
	'billing.addLineItem': 'Add line item',
	'billing.saveInvoice': 'Save Invoice'
};

const TA: Record<I18nKey, string> = {
	'nav.dashboard': 'முகப்பு (Dashboard)',
	'nav.billing': 'பில்லிங்',
	'nav.inventory': 'சரக்கு (Inventory)',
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
	'settings.title': 'அமைப்புகள்',
	'settings.subtitle': 'பொது அமைப்புகள், GST வரி விகிதங்கள் மற்றும் அறிவிப்புகளை நிர்வகிக்கவும்.',
	'settings.save': 'அமைப்புகளை சேமி (Ctrl+S)',
	'settings.appearanceTitle': 'தோற்றம், எழுத்துரு & மொழி',
	'settings.language': 'மொழி',
	'settings.fontFamily': 'எழுத்துரு வகை',
	'settings.fontSize': 'எழுத்து அளவு',
	'settings.density': 'திரை இடைவெளி',
	'settings.storeProfile': 'கடை விவரங்கள்',
	'settings.shopName': 'கடை / நிறுவனப் பெயர்',
	'settings.homeState': 'உங்கள் மாநிலம்',
	'settings.localAiTitle': 'உள்ளூர் AI உதவியாளர் (Ollama)',
	'settings.usersOtpTitle': 'பயனர்கள் & நிர்வாக OTP அணுகல்',
	'dashboard.title': 'முகப்பு',
	'dashboard.todaysSales': 'இன்றைய விற்பனை',
	'dashboard.lowStock': 'குறைந்த இருப்பு',
	'dashboard.recentActivity': 'சமீபத்திய செயல்பாடுகள்',
	'inventory.title': 'சரக்கு இருப்பு',
	'inventory.addProduct': 'பொருள் சேர்',
	'inventory.importFile': 'பில் / கோப்பு இறக்குமதி',
	'billing.title': 'பில்லிங் கவுண்டர்',
	'billing.customerName': 'வாடிக்கையாளர் பெயர்',
	'billing.phoneNumber': 'கைபேசி எண்',
	'billing.addLineItem': 'பொருள் சேர்',
	'billing.saveInvoice': 'பில் சேமி'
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
