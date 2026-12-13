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
