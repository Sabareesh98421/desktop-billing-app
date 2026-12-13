export type NavigationId = 'dashboard' | 'billing' | 'inventory' | 'parties' | 'reports' | 'settings';

export interface NavigationItem {
	id: NavigationId;
	label: string;
	href: string;
}

export const navigationItems: NavigationItem[] = [
	{ id: 'dashboard', label: 'Dashboard', href: '/dashboard' },
	{ id: 'billing', label: 'Billing counter', href: '/billing' },
	{ id: 'inventory', label: 'Inventory', href: '/' },
	{ id: 'parties', label: 'Parties', href: '/parties' },
	{ id: 'reports', label: 'Reports', href: '/reports' },
	{ id: 'settings', label: 'Settings', href: '/settings' }
];
