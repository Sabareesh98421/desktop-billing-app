import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	isNavItemActive,
	navigationItems,
	resolveRouteMeta
} from '../src/lib/components/navigation';

describe('Application navigation', () => {
	it('matches Stitch desktop sidebar navigation items and Inventory sub-navigation', () => {
		expect(navigationItems.map(({ label, href }) => ({ label, href }))).toEqual([
			{ label: 'Dashboard', href: '/dashboard' },
			{ label: 'Billing', href: '/billing' },
			{ label: 'Inventory', href: '/' },
			{ label: 'Creditors', href: '/creditors' },
			{ label: 'Debtors', href: '/debtors' },
			{ label: 'Reports', href: '/reports' },
			{ label: 'Agent', href: '/agent' },
			{ label: 'Settings', href: '/settings' }
		]);

		const inventory = navigationItems.find((i) => i.id === 'inventory');
		expect(inventory?.children).toEqual([
			{ label: 'Stock & SKUs', href: '/' },
			{ label: 'Import Bill / File', href: '/inventory/import' }
		]);
	});

	it('uses unique top-level route destinations', () => {
		const hrefs = navigationItems.map((item) => item.href);
		expect(new Set(hrefs).size).toBe(hrefs.length);
	});

	it('has a Svelte page for every navigation and sub-navigation destination', () => {
		const allHrefs = navigationItems.flatMap((item) => [
			item.href,
			...(item.children?.map((c) => c.href) ?? [])
		]);
		for (const href of new Set(allHrefs)) {
			const cleanPath = href.split('#')[0] || '/';
			const routeFile = cleanPath === '/' ? 'src/routes/+page.svelte' : `src/routes${cleanPath}/+page.svelte`;
			expect(existsSync(routeFile), `missing ${routeFile}`).toBe(true);
		}
	});

	it('resolves route metadata and active navigation state across top-level and child routes (Issue #1)', () => {
		expect(resolveRouteMeta('/billing')).toMatchObject({
			id: 'billing',
			title: 'Billing Counter'
		});
		expect(resolveRouteMeta('/inventory/import').id).toBe('inventory');
		expect(resolveRouteMeta('/settings#tax').id).toBe('settings');

		const inventoryItem = navigationItems.find((i) => i.id === 'inventory')!;
		expect(isNavItemActive(inventoryItem, '/')).toBe(true);
		expect(isNavItemActive(inventoryItem, '/inventory/import')).toBe(true);
		expect(isNavItemActive(inventoryItem, '/billing')).toBe(false);
	});
});
