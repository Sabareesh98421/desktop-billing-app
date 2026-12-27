export type NavigationId =
	| 'dashboard'
	| 'billing'
	| 'inventory'
	| 'creditors'
	| 'debtors'
	| 'reports'
	| 'agent'
	| 'settings';

export interface NavigationChild {
	label: string;
	href: string;
}

export interface NavigationItem {
	id: NavigationId;
	label: string;
	href: string;
	children?: NavigationChild[];
}

export const navigationItems: NavigationItem[] = [
	{ id: 'dashboard', label: 'Dashboard', href: '/dashboard' },
	{ id: 'billing', label: 'Billing', href: '/billing' },
	{
		id: 'inventory',
		label: 'Inventory',
		href: '/',
		children: [
			{ label: 'Stock & SKUs', href: '/' },
			{ label: 'Import Bill / File', href: '/inventory/import' }
		]
	},
	{ id: 'creditors', label: 'Creditors', href: '/creditors' },
	{ id: 'debtors', label: 'Debtors', href: '/debtors' },
	{ id: 'reports', label: 'Reports', href: '/reports' },
	{ id: 'agent', label: 'Agent', href: '/agent' },
	{
		id: 'settings',
		label: 'Settings',
		href: '/settings',
		children: [
			{ label: 'General', href: '/settings#general' },
			{ label: 'Tax & GST', href: '/settings#tax' },
			{ label: 'Alerts', href: '/settings#alerts' }
		]
	}
];

export interface RouteMeta {
	id: NavigationId;
	title: string;
	subtitle: string;
}

const ROUTE_META: Record<string, RouteMeta> = {
	'/dashboard': { id: 'dashboard', title: 'Dashboard', subtitle: 'Daily business overview' },
	'/billing': { id: 'billing', title: 'Billing Counter', subtitle: 'Fast GST & non-GST invoicing' },
	'/': { id: 'inventory', title: 'Inventory', subtitle: 'Catalog and stock control' },
	'/inventory/import': {
		id: 'inventory',
		title: 'Import Inventory',
		subtitle: 'Import supplier bills, Excel, and PDF'
	},
	'/creditors': { id: 'creditors', title: 'Creditors', subtitle: 'Suppliers & payables' },
	'/debtors': { id: 'debtors', title: 'Debtors', subtitle: 'Customers & receivables' },
	'/reports': { id: 'reports', title: 'Reports', subtitle: 'Sales, GST & stock analytics' },
	'/agent': { id: 'agent', title: 'Agent', subtitle: 'Numbers query assistant' },
	'/settings': { id: 'settings', title: 'Settings', subtitle: 'General, Tax & GST, and Alerts' }
};

export function resolveRouteMeta(pathname: string): RouteMeta {
	const clean = pathname.split('#')[0] || '/';
	return ROUTE_META[clean] ?? ROUTE_META['/'];
}

export function isNavItemActive(item: NavigationItem, pathname: string): boolean {
	const clean = pathname.split('#')[0] || '/';
	if (item.href === clean) return true;
	return item.children?.some((child) => child.href.split('#')[0] === clean) ?? false;
}
