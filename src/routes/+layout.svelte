<script lang="ts">
	import { onMount } from 'svelte';
	import '@fontsource/manrope/500.css';
	import '@fontsource/manrope/600.css';
	import '@fontsource/manrope/700.css';
	import '@fontsource/public-sans/600.css';
	import '@fontsource/public-sans/700.css';
	import '@fontsource/red-hat-mono/500.css';
	import '@fontsource/red-hat-mono/600.css';
	import '../app.css';
	import { applyGeneralPreferences, loadGeneralPreferences } from '$lib/features/settings';
	import { syncAppLanguage } from '$lib/i18n/state.svelte';

	let { children } = $props();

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

{@render children()}
