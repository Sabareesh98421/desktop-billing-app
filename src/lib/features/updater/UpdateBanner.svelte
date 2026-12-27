<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import Download from '@lucide/svelte/icons/download';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import ShieldAlert from '@lucide/svelte/icons/shield-alert';
	import { Button } from '$lib/components/ui/button';
	import {
		applyNativeUpdateAndRelaunch,
		checkForMandatoryUpdate,
		downloadNativeUpdateInBackground,
		initialUpdateState,
		summarizeReleaseNotes,
		type NativeUpdateHandle,
		type UpdateState
	} from './updater';

	const CHECK_INTERVAL_MS = 30 * 60 * 1000;

	let updateState = $state<UpdateState>(initialUpdateState());
	let nativeHandle = $state<NativeUpdateHandle | null>(null);
	let pollTimer: ReturnType<typeof setInterval> | null = null;
	let manualToastTimer: ReturnType<typeof setTimeout> | null = null;
	let showManualStatus = $state(false);
	let checking = false;

	async function runCheck(manual = false) {
		if (
			checking ||
			updateState.phase === 'downloading' ||
			updateState.phase === 'ready' ||
			updateState.phase === 'installing'
		) {
			return;
		}
		checking = true;
		if (manual) {
			updateState = { ...updateState, phase: 'checking', error: '' };
			window.dispatchEvent(new CustomEvent('desktop-billing:update-state', { detail: updateState }));
		}
		const { state: next, nativeHandle: handle } = await checkForMandatoryUpdate();
		updateState = next;
		nativeHandle = handle;
		checking = false;

		window.dispatchEvent(new CustomEvent('desktop-billing:update-state', { detail: updateState }));

		if (manual && (next.phase === 'up-to-date' || next.phase === 'error')) {
			showManualStatus = true;
			if (manualToastTimer) clearTimeout(manualToastTimer);
			manualToastTimer = setTimeout(() => {
				showManualStatus = false;
			}, 5000);
		}

		// Automatically download signed desktop updates silently while the user keeps working
		if (next.phase === 'available' && handle) {
			await startBackgroundDownload(handle);
		}
	}

	async function startBackgroundDownload(handle: NativeUpdateHandle) {
		updateState = { ...updateState, phase: 'downloading', progressPercent: 0, error: '' };
		window.dispatchEvent(new CustomEvent('desktop-billing:update-state', { detail: updateState }));

		const dl = await downloadNativeUpdateInBackground(
			handle,
			(downloadedBytes, totalBytes, percent) => {
				updateState = {
					...updateState,
					phase: 'downloading',
					downloadedBytes,
					totalBytes,
					progressPercent: percent
				};
			}
		);

		if (!dl.ok) {
			updateState = {
				...updateState,
				phase: 'error',
				error: `Background update download failed: ${dl.error}`
			};
		} else {
			updateState = { ...updateState, phase: 'ready', progressPercent: 100, error: '' };
		}
		window.dispatchEvent(new CustomEvent('desktop-billing:update-state', { detail: updateState }));
	}

	async function handleInstallAndRelaunch() {
		if (!nativeHandle || updateState.phase === 'installing') return;
		updateState = { ...updateState, phase: 'installing', error: '' };
		const res = await applyNativeUpdateAndRelaunch(nativeHandle);
		if (!res.ok) {
			updateState = {
				...updateState,
				phase: 'ready',
				error: `Could not install update automatically: ${res.error}`
			};
		}
	}

	onMount(() => {
		const startTimer = setTimeout(() => {
			void runCheck();
		}, 1500);
		pollTimer = setInterval(() => {
			void runCheck();
		}, CHECK_INTERVAL_MS);

		const onManualCheck = () => {
			void runCheck(true);
		};
		window.addEventListener('desktop-billing:check-updates', onManualCheck);

		return () => {
			clearTimeout(startTimer);
			if (pollTimer) clearInterval(pollTimer);
			if (manualToastTimer) clearTimeout(manualToastTimer);
			window.removeEventListener('desktop-billing:check-updates', onManualCheck);
		};
	});

	onDestroy(() => {
		if (pollTimer) clearInterval(pollTimer);
		if (manualToastTimer) clearTimeout(manualToastTimer);
	});

	let showBanner = $derived(
		updateState.phase === 'downloading' ||
			updateState.phase === 'ready' ||
			updateState.phase === 'installing' ||
			(updateState.phase === 'available' && updateState.latestVersion !== null)
	);
</script>

{#if showBanner}
	<div
		role="status"
		aria-live="polite"
		class="border-b border-warning bg-warning-container px-gutter-md py-2 text-body-sm text-on-warning-container"
	>
		<div class="mx-auto flex max-w-[var(--layout-content-max)] flex-wrap items-center justify-between gap-gutter-sm">
			<div class="flex min-w-0 items-center gap-gutter-sm">
				{#if updateState.phase === 'downloading' || updateState.phase === 'installing'}
					<RefreshCw class="size-4 shrink-0 animate-spin" aria-hidden="true" />
				{:else}
					<ShieldAlert class="size-4 shrink-0" aria-hidden="true" />
				{/if}
				<div class="min-w-0">
					{#if updateState.phase === 'downloading'}
						<span class="font-semibold">
							Downloading mandatory update v{updateState.latestVersion} in background
							{#if updateState.progressPercent !== null}
								({updateState.progressPercent}%)
							{/if}
						</span>
						<span class="ml-1 text-on-warning-container/85">
							— keep working normally; your active cart & drafts are auto-saved.
						</span>
					{:else if updateState.phase === 'ready'}
						<span class="font-semibold">
							Mandatory update v{updateState.latestVersion} is ready to install.
						</span>
						<span class="ml-1 text-on-warning-container/85">
							Finish saving your current bill, then click Install & Relaunch (active drafts are preserved).
						</span>
					{:else if updateState.phase === 'installing'}
						<span class="font-semibold">Installing v{updateState.latestVersion} and relaunching…</span>
					{:else}
						<span class="font-semibold">
							Mandatory update v{updateState.latestVersion} is available
						</span>
						<span class="ml-1 text-on-warning-container/85">
							(current: v{updateState.currentVersion}). Finish your current work and update — active data is preserved.
						</span>
					{/if}
					{#if updateState.releaseNotes}
						<p class="truncate text-label-sm text-on-warning-container/80">
							{summarizeReleaseNotes(updateState.releaseNotes, 160)}
						</p>
					{/if}
					{#if updateState.error}
						<p class="text-label-sm font-semibold text-error">{updateState.error}</p>
					{/if}
				</div>
			</div>

			<div class="flex shrink-0 items-center gap-gutter-xs">
				{#if updateState.phase === 'ready' && nativeHandle}
					<Button
						type="button"
						size="sm"
						class="h-8 rounded-sm bg-primary text-on-primary"
						onclick={handleInstallAndRelaunch}
					>
						<Download class="size-3.5" /> Install & Relaunch
					</Button>
				{:else if updateState.phase === 'available' && updateState.transport === 'github-release'}
					<a
						href={updateState.releaseUrl}
						target="_blank"
						rel="noopener noreferrer"
						class="inline-flex h-8 items-center gap-1.5 rounded-sm bg-primary px-3 text-label-sm font-semibold text-on-primary hover:bg-primary-container"
					>
						<ExternalLink class="size-3.5" aria-hidden="true" />
						Download v{updateState.latestVersion}
					</a>
				{/if}
			</div>
		</div>
	</div>
{:else if showManualStatus}
	<div
		role="status"
		aria-live="polite"
		class="border-b px-gutter-md py-1.5 text-body-sm {updateState.phase === 'error'
			? 'border-error bg-error-container text-on-error-container'
			: 'border-success bg-success-container text-on-success-container'}"
	>
		<div class="mx-auto flex max-w-[var(--layout-content-max)] items-center justify-between gap-gutter-sm">
			<span>
				{#if updateState.phase === 'error'}
					Could not check for updates: {updateState.error}
				{:else}
					You are on the latest version (v{updateState.currentVersion}). Background updates stay active.
				{/if}
			</span>
			<button
				type="button"
				onclick={() => (showManualStatus = false)}
				class="cursor-pointer text-label-sm font-semibold underline"
			>
				Dismiss
			</button>
		</div>
	</div>
{/if}
