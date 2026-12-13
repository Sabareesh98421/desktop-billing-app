<script lang="ts">
	import { formatMinorUnits } from '$lib/features/inventory';
	import type { ReportsAnalytics } from '$lib/features/reports/analytics';
	import { getAppLanguage } from '$lib/i18n/state.svelte';

	let {
		analytics,
		showReportsLink = false
	}: {
		analytics: ReportsAnalytics;
		showReportsLink?: boolean;
	} = $props();

	let lang = $derived(getAppLanguage());
	let sevenDayTotalMinor = $derived(
		analytics.dailySales.reduce((s, d) => s + d.grandTotalMinor, 0)
	);
	let sevenDayBills = $derived(
		analytics.dailySales.reduce((s, d) => s + d.billCount, 0)
	);
</script>

<section
	aria-label="Sales and inventory metrics charts"
	class="grid grid-cols-1 gap-gutter-md lg:grid-cols-12"
>
	<!-- Left (7 cols): 7-Day Net Sales Bar Chart -->
	<article class="flex flex-col justify-between gap-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg lg:col-span-7">
		<header class="flex flex-wrap items-start justify-between gap-gutter-sm">
			<div>
				<h2 class="font-heading text-headline-md font-semibold text-on-surface">
					{lang === 'ta' ? 'கடந்த 7 நாள் விற்பனை போக்கு' : '7-Day Sales Trend'}
				</h2>
				<p class="text-body-sm text-on-surface-variant">
					{lang === 'ta'
						? 'ரத்து பில்கள் நீக்கப்பட்ட நிகர விற்பனை (₹)'
						: 'Net posted daily revenue excluding reversals'}
				</p>
			</div>
			<div class="text-right">
				<p class="tabular-mono text-mono-md font-semibold text-primary">
					₹{formatMinorUnits(sevenDayTotalMinor)}
				</p>
				<p class="tabular-mono text-label-sm text-on-surface-variant">
					{sevenDayBills} {lang === 'ta' ? 'பில்கள்' : 'bills'}
				</p>
			</div>
		</header>

		<div class="flex h-44 items-end gap-gutter-sm pt-gutter-sm" role="img" aria-label="7-day daily sales bar chart">
			{#each analytics.dailySales as day (day.dateKey)}
				<div class="flex h-full flex-1 flex-col items-center justify-end gap-1.5">
					<span class="tabular-mono text-label-sm text-on-surface-variant">
						{day.grandTotalMinor > 0 ? `₹${formatMinorUnits(day.grandTotalMinor)}` : '—'}
					</span>
					<div class="flex h-28 w-full items-end justify-center rounded-sm bg-surface-container-low px-1">
						{#if day.heightPct > 0}
							<div
								title={`${day.label}: ₹${formatMinorUnits(day.grandTotalMinor)} (${day.billCount} bills)`}
								style={`height: ${day.heightPct}%`}
								class="w-full max-w-10 rounded-t-sm bg-primary transition-all duration-200 hover:bg-primary-container"
							></div>
						{:else}
							<div class="h-1 w-full max-w-10 rounded-sm bg-outline-variant/60"></div>
						{/if}
					</div>
					<span class="tabular-mono text-label-sm text-on-surface-variant whitespace-nowrap">
						{day.label}
					</span>
				</div>
			{/each}
		</div>
	</article>

	<!-- Right (5 cols): Top SKUs by Stock Value Horizontal Bar Chart -->
	<article class="flex flex-col justify-between gap-gutter-md rounded-card border border-outline-variant bg-surface p-gutter-lg lg:col-span-5">
		<header class="flex items-start justify-between gap-gutter-sm">
			<div>
				<h2 class="font-heading text-headline-md font-semibold text-on-surface">
					{lang === 'ta' ? 'முக்கிய சரக்கு மதிப்பு' : 'Top SKUs by Stock Value'}
				</h2>
				<p class="text-body-sm text-on-surface-variant">
					{lang === 'ta'
						? `மொத்த இருப்பு: ₹${formatMinorUnits(analytics.stockValueMinor)}`
						: `Total inventory: ₹${formatMinorUnits(analytics.stockValueMinor)}`}
				</p>
			</div>
			{#if showReportsLink}
				<a href="/reports" class="text-label-lg font-semibold text-primary hover:underline">
					{lang === 'ta' ? 'அறிக்கைகள் →' : 'Reports →'}
				</a>
			{/if}
		</header>

		{#if analytics.topSkus.length === 0}
			<p class="py-gutter-lg text-center text-body-sm text-on-surface-variant">
				{lang === 'ta' ? 'சரக்கு தரவு இன்னும் இல்லை.' : 'No inventory data yet.'}
			</p>
		{:else}
			<ul class="space-y-gutter-sm">
				{#each analytics.topSkus as item (item.id)}
					<li class="space-y-1">
						<div class="flex items-center justify-between gap-gutter-sm text-body-sm">
							<span class="truncate font-medium text-on-surface">{item.name}</span>
							<span class="tabular-mono shrink-0 text-mono-sm font-semibold text-on-surface">
								₹{formatMinorUnits(item.stockValueMinor)}
							</span>
						</div>
						<div class="h-2 w-full overflow-hidden rounded-sm bg-surface-container-low">
							<div
								style={`width: ${item.widthPct}%`}
								class="h-full rounded-sm transition-all duration-200 {item.status === 'Out'
									? 'bg-error'
									: item.status === 'Low'
										? 'bg-warning'
										: 'bg-primary'}"
							></div>
						</div>
					</li>
				{/each}
			</ul>
		{/if}
	</article>
</section>
