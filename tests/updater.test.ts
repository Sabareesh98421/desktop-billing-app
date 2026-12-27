import { describe, expect, it } from 'vitest';
import {
	checkGitHubLatestRelease,
	compareSemver,
	computeDownloadPercent,
	downloadNativeUpdateInBackground,
	isUpdateRequired,
	parseSemver,
	summarizeReleaseNotes,
	type NativeUpdateHandle
} from '../src/lib/features/updater';

describe('Mandatory non-disruptive application updater', () => {
	it('parses and compares semantic versions accurately across tags and patch bumps', () => {
		expect(parseSemver('v0.3.0')).toEqual([0, 3, 0]);
		expect(parseSemver('1.2.10-rc.1')).toEqual([1, 2, 10]);
		expect(parseSemver('invalid')).toBeNull();

		expect(compareSemver('0.3.0', '0.2.0')).toBeGreaterThan(0);
		expect(compareSemver('0.2.0', '0.2.0')).toBe(0);
		expect(compareSemver('0.2.0', '0.3.0')).toBeLessThan(0);
		expect(compareSemver('1.0.0', '0.9.9')).toBeGreaterThan(0);

		expect(isUpdateRequired('0.2.0', '0.3.0')).toBe(true);
		expect(isUpdateRequired('0.3.0', '0.3.0')).toBe(false);
		expect(isUpdateRequired('0.3.1', '0.3.0')).toBe(false);
	});

	it('tracks background download progress cleanly without throwing', async () => {
		expect(computeDownloadPercent(50, 200)).toBe(25);
		expect(computeDownloadPercent(250, 200)).toBe(100);
		expect(computeDownloadPercent(10, null)).toBeNull();

		const events: Array<number | null> = [];
		const mockHandle: NativeUpdateHandle = {
			version: '0.3.0',
			body: '## Fixes\n- Printing & PDF',
			async download(onEvent) {
				onEvent?.({ event: 'Started', data: { contentLength: 1000 } });
				onEvent?.({ event: 'Progress', data: { chunkLength: 400 } });
				onEvent?.({ event: 'Progress', data: { chunkLength: 600 } });
				onEvent?.({ event: 'Finished' });
			},
			async install() {}
		};

		const res = await downloadNativeUpdateInBackground(mockHandle, (_dl, _tot, pct) => {
			events.push(pct);
		});
		expect(res).toEqual({ ok: true });
		expect(events).toEqual([0, 40, 100, 100]);
	});

	it('parses GitHub latest release response and ignores drafts or offline failures safely', async () => {
		const okFetch = (async () =>
			new Response(
				JSON.stringify({
					tag_name: 'v0.3.0',
					body: '## Release 0.3.0\n- Mandatory updates\n- Printing & PDF',
					html_url: 'https://github.com/Sabareesh98421/desktop-billing-app/releases/tag/v0.3.0',
					draft: false
				}),
				{ status: 200 }
			)) as unknown as typeof fetch;

		const release = await checkGitHubLatestRelease(okFetch);
		expect(release?.version).toBe('0.3.0');
		expect(summarizeReleaseNotes(release?.notes ?? '')).toContain('Mandatory updates');

		const offlineFetch = (async () => {
			throw new Error('offline');
		}) as unknown as typeof fetch;
		expect(await checkGitHubLatestRelease(offlineFetch)).toBeNull();
	});
});
