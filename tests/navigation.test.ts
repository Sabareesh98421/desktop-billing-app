import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { navigationItems } from '../src/lib/components/navigation';

describe('Application navigation', () => {
	it('provides a real href for every visible module', () => {
		expect(navigationItems.map(({ label, href }) => ({ label, href }))).toEqual([
			{ label: 'Dashboard', href: '/dashboard' },
			{ label: 'Billing counter', href: '/billing' },
			{ label: 'Inventory', href: '/' },
			{ label: 'Parties', href: '/parties' },
			{ label: 'Reports', href: '/reports' },
			{ label: 'Agent', href: '/agent' },
			{ label: 'Settings', href: '/settings' }
		]);
	});

	it('uses unique route destinations', () => {
		const hrefs = navigationItems.map((item) => item.href);
		expect(new Set(hrefs).size).toBe(hrefs.length);
	});

	it('has a Svelte page for every navigation destination', () => {
		for (const item of navigationItems) {
			const routeFile = item.href === '/' ? 'src/routes/+page.svelte' : `src/routes${item.href}/+page.svelte`;
			expect(existsSync(routeFile), `${item.label} is missing ${routeFile}`).toBe(true);
		}
	});
});
