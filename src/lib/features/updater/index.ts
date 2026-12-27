export {
	APP_VERSION,
	GITHUB_RELEASES_API,
	GITHUB_RELEASES_PAGE,
	GITHUB_REPO,
	applyNativeUpdateAndRelaunch,
	checkForMandatoryUpdate,
	checkGitHubLatestRelease,
	compareSemver,
	computeDownloadPercent,
	downloadNativeUpdateInBackground,
	initialUpdateState,
	isTauriRuntime,
	isUpdateRequired,
	parseSemver,
	summarizeReleaseNotes,
	type GitHubReleaseInfo,
	type NativeUpdateHandle,
	type UpdatePhase,
	type UpdateState,
	type UpdateTransport
} from './updater';

export { default as UpdateBanner } from './UpdateBanner.svelte';
