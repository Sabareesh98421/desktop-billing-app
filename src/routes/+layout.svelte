<script lang="ts">
	import { onMount } from 'svelte';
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
