<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import '@fontsource/manrope/latin-500.css';
	import '@fontsource/manrope/latin-600.css';
	import '@fontsource/manrope/latin-700.css';
	import '@fontsource/public-sans/latin-600.css';
	import '@fontsource/public-sans/latin-700.css';
	import '@fontsource/red-hat-mono/latin-500.css';
	import '@fontsource/red-hat-mono/latin-600.css';
	import '../app.css';
	import AppShell from '$lib/components/app-shell.svelte';
	import { resolveRouteMeta } from '$lib/components/navigation';
	import { applyGeneralPreferences, loadGeneralPreferences } from '$lib/features/settings';
	import { syncAppLanguage } from '$lib/i18n/state.svelte';

	let { children } = $props();

	let currentPath = $derived(page.url.pathname);
	let routeMeta = $derived(resolveRouteMeta(currentPath));

	onMount(() => {
		const sync = () => {
			const prefs = loadGeneralPreferences();
			applyGeneralPreferences(prefs);
			syncAppLanguage(prefs.language);
		};
		sync();
		window.addEventListener('desktop-billing:prefs-changed', sync);
		window.addEventListener('storage', sync);
		return () => {
			window.removeEventListener('desktop-billing:prefs-changed', sync);
			window.removeEventListener('storage', sync);
		};
	});
</script>

<AppShell
	title={routeMeta.title}
	subtitle={routeMeta.subtitle}
	{currentPath}
	hideSidebar={routeMeta.hideSidebar}
>
	{@render children()}
</AppShell>
