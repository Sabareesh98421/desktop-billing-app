<script lang="ts">
	import ModuleStatusPage from '$lib/components/module-status-page.svelte';
	import { tr } from '$lib/i18n/state.svelte';
</script>

<ModuleStatusPage
	title={tr('dashboard.party')}
	currentPath="/parties"
	status={tr('common.comingSoon')}
	description={tr('status.partiesDesc')}
/>
