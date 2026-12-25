import { describe, expect, it } from 'vitest';
import {
	ALLOWED_LOCAL_AI_MODELS,
	assessLocalAiCompatibility,
	isAllowedLocalAiModel,
	recommendLocalAiModel
} from '../src/lib/features/settings/ai';

describe('recommendLocalAiModel (multitasking-aware sizing)', () => {
	it('recommends disabling local AI on low-RAM machines (< 6 GB) to protect multitasking', () => {
		const rec = recommendLocalAiModel({ totalRamMb: 4096, freeDiskMb: 20_000, cpuCores: 4 });
		expect(rec.canRunLocalAi).toBe(false);
		expect(rec.model).toBeNull();
		expect(rec.multitaskingHeadroomMb).toBeGreaterThanOrEqual(4096);
	});

	it('recommends disabling local AI when free disk space is too low (< 3 GB)', () => {
		const rec = recommendLocalAiModel({ totalRamMb: 16_384, freeDiskMb: 2048, cpuCores: 8 });
		expect(rec.canRunLocalAi).toBe(false);
		expect(rec.model).toBeNull();
	});

	it('picks ultra-light 1.5B model on 8 GB machines while reserving >= 5 GB for multitasking', () => {
		const rec = recommendLocalAiModel({ totalRamMb: 8192, freeDiskMb: 20_000, cpuCores: 4 });
		expect(rec.canRunLocalAi).toBe(true);
		expect(rec.model).toBe('qwen2.5:1.5b');
		expect(rec.safeAiRamMb).toBeLessThanOrEqual(3277);
		expect(rec.multitaskingHeadroomMb).toBeGreaterThanOrEqual(4915);
	});

	it('picks balanced 3B model on 12 GB machines with generous multitasking headroom', () => {
		const rec = recommendLocalAiModel({ totalRamMb: 12_288, freeDiskMb: 30_000, cpuCores: 6 });
		expect(rec.canRunLocalAi).toBe(true);
		expect(rec.model).toBe('qwen2.5:3b');
		expect(rec.multitaskingHeadroomMb).toBeGreaterThanOrEqual(7372);
	});

	it('caps at 7B on 16+ GB machines so the app never hogs RAM during multitasking', () => {
		const rec = recommendLocalAiModel({ totalRamMb: 32_768, freeDiskMb: 80_000, cpuCores: 12 });
		expect(rec.canRunLocalAi).toBe(true);
		expect(rec.model).toBe('qwen2.5:7b');
		expect(rec.multitaskingHeadroomMb).toBeGreaterThanOrEqual(19_660);
	});

	it('strictly validates allowed Ollama model tags including small Google Gemma models', () => {
		expect(ALLOWED_LOCAL_AI_MODELS).toContain('gemma3:1b');
		expect(ALLOWED_LOCAL_AI_MODELS).toContain('gemma2:2b');
		expect(ALLOWED_LOCAL_AI_MODELS).toContain('gemma3:4b');
		for (const m of ALLOWED_LOCAL_AI_MODELS) {
			expect(isAllowedLocalAiModel(m)).toBe(true);
		}
		expect(isAllowedLocalAiModel('qwen2.5:7b; rm -rf /')).toBe(false);
		expect(isAllowedLocalAiModel('')).toBe(false);
	});

	it('marks mobile or sub-4GB/single-core systems as unsupported', () => {
		expect(
			assessLocalAiCompatibility(
				{ totalRamMb: 3072, freeDiskMb: 20_000, cpuCores: 4, ollamaInstalled: false },
				false
			)
		).toEqual({ status: 'unsupported', gaps: [] });
		expect(
			assessLocalAiCompatibility(
				{ totalRamMb: 8192, freeDiskMb: 20_000, cpuCores: 8, ollamaInstalled: false },
				true
			)
		).toEqual({ status: 'unsupported', gaps: [] });
	});

	it('lists exact lacking upgrades (ram, disk, ollama) when upgradeable', () => {
		expect(
			assessLocalAiCompatibility({
				totalRamMb: 4096,
				freeDiskMb: 1500,
				cpuCores: 4,
				ollamaInstalled: false
			})
		).toEqual({ status: 'needs-upgrade', gaps: ['ram', 'disk', 'ollama'] });
	});
});
