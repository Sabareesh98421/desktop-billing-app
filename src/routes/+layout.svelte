<script lang="ts">
	import { onMount } from 'svelte';
	import '../app.css';
	import { applyGeneralPreferences, loadGeneralPreferences } from '$lib/features/settings';

	let { children } = $props();

	onMount(() => {
		applyGeneralPreferences(loadGeneralPreferences());
	});
</script>

{@render children()}
