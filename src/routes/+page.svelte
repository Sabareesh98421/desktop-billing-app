<script lang="ts">
	import { appConfig } from '$lib';
</script>

<main class="min-h-dvh bg-background p-gutter-lg text-on-background">
	<div class="mx-auto max-w-[var(--layout-content-max)] rounded-card border border-outline-variant bg-surface p-gutter-lg">
		<h1 class="font-heading text-headline-lg font-bold text-on-surface">
			{appConfig.app.name}
		</h1>
		<p class="mt-gutter-xs text-body-sm text-on-surface-variant">
			Project scaffold ready — database driver: <span class="tabular-mono">{appConfig.database.driver}</span>,
			transport: <span class="tabular-mono">{appConfig.transport.driver}</span>.
		</p>
	</div>
</main>
