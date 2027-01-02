import { transport, type TransportClient } from '../../adapters';
import type { Result } from '../../errors';

export const ALLOWED_LOCAL_AI_MODELS = [
	'qwen2.5:1.5b',
	'llama3.2:1b',
	'gemma3:1b',
	'gemma2:2b',
	'qwen2.5:3b',
	'llama3.2:3b',
	'gemma3:4b',
	'qwen2.5:7b'
] as const;

export type AllowedLocalAiModel = string;

const SAFE_LOCAL_MODEL_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,63}$/;

export interface LocalAiInsightResponse {
	status: 'ok' | 'ollama_not_installed' | 'ollama_stopped' | 'model_missing' | 'ollama_error';
	model: string;
	response: string;
	note: string;
}

export interface SystemSpecs {
	totalRamMb: number;
	freeDiskMb: number;
	cpuCores: number;
}

export interface LocalAiRecommendation {
	canRunLocalAi: boolean;
	model: string | null;
	tierLabel: string;
	estimatedRamMb: number;
	safeAiRamMb: number;
	multitaskingHeadroomMb: number;
	reason: string;
}

export type LocalAiEnvironmentStatus = 'ready' | 'ollama_stopped' | 'ollama_not_installed';

export interface LocalAiEnvironment {
	status: LocalAiEnvironmentStatus;
	ollamaInstalled: boolean;
	ollamaRunning: boolean;
	ollamaVersion: string | null;
	installedModels: string[];
	safeModels: string[];
	totalRamMb: number;
	freeDiskMb: number;
	cpuCores: number;
	safeAiRamMb: number;
	multitaskingHeadroomMb: number;
	canRunLocalAi: boolean;
	recommendedModel: string | null;
	tierLabel: string;
	reason: string;
	installerChoice: string | null;
	installerEnabled: boolean | null;
	installerModel: string | null;
}

export function isAllowedLocalAiModel(model: string): boolean {
	return SAFE_LOCAL_MODEL_RE.test(model) && !model.includes('..');
}

export function isEmbeddingModel(name: string): boolean {
	const low = name.toLowerCase();
	return (
		low.includes('embed') ||
		low.includes('all-minilm') ||
		low.includes('minilm') ||
		low.startsWith('bge-') ||
		low.startsWith('bge:') ||
		low.includes('/bge-')
	);
}

/**
 * Picks (1) preferredModel if installed, else (2) first installed completion model, else null.
 * Filters out embedding-only models and invalid model tags.
 */
export function resolveActiveLocalModel(
	preferredModel: string,
	installedModels: readonly string[]
): string | null {
	const usable = installedModels.filter((m) => isAllowedLocalAiModel(m) && !isEmbeddingModel(m));
	if (usable.length === 0) return null;
	const pref = preferredModel.trim();
	if (pref && isAllowedLocalAiModel(pref)) {
		const exact = usable.find((m) => m === pref || (!pref.includes(':') && m === `${pref}:latest`));
		if (exact) return exact;
	}
	return usable[0] ?? null;
}

/**
 * Multitasking-aware local AI model selector.
 * Reserves at least 60% of total RAM (minimum 4 GB) for the OS, Billing app, and other open apps.
 */
export function recommendLocalAiModel(specs: SystemSpecs): LocalAiRecommendation {
	const totalRamMb = Math.max(0, Math.floor(specs.totalRamMb));
	const freeDiskMb = Math.max(0, Math.floor(specs.freeDiskMb));
	const minReservedMb = 4096;
	const sixtyPercentReserveMb = Math.ceil(totalRamMb * 0.6);
	const multitaskingHeadroomMb = Math.max(minReservedMb, sixtyPercentReserveMb);
	const safeAiRamMb = Math.max(0, totalRamMb - multitaskingHeadroomMb);

	if (totalRamMb < 6144 || safeAiRamMb < 1536) {
		return {
			canRunLocalAi: false,
			model: null,
			tierLabel: 'Disabled (Low RAM)',
			estimatedRamMb: 0,
			safeAiRamMb,
			multitaskingHeadroomMb,
			reason:
				'Less than 6 GB total RAM detected. Keeping Local AI off protects smooth multitasking with other apps.'
		};
	}

	if (freeDiskMb < 3072) {
		return {
			canRunLocalAi: false,
			model: null,
			tierLabel: 'Disabled (Low Disk)',
			estimatedRamMb: 0,
			safeAiRamMb,
			multitaskingHeadroomMb,
			reason:
				'At least 3 GB of free disk space is needed to safely store a compact local AI model.'
		};
	}

	if (safeAiRamMb >= 5600 && freeDiskMb >= 8192) {
		return {
			canRunLocalAi: true,
			model: 'qwen2.5:7b',
			tierLabel: 'Standard Multitasking (7B)',
			estimatedRamMb: 4800,
			safeAiRamMb,
			multitaskingHeadroomMb,
			reason:
				'Strong multilingual & SQL accuracy while leaving over 60% of system RAM free for multitasking.'
		};
	}

	if (safeAiRamMb >= 3400 && freeDiskMb >= 5120) {
		return {
			canRunLocalAi: true,
			model: 'qwen2.5:3b',
			tierLabel: 'Balanced Multitasking (3B)',
			estimatedRamMb: 2200,
			safeAiRamMb,
			multitaskingHeadroomMb,
			reason:
				'Fast local billing queries (~2.2 GB RAM) with plenty of headroom for other desktop apps.'
		};
	}

	return {
		canRunLocalAi: true,
		model: 'qwen2.5:1.5b',
		tierLabel: 'Ultra-Light Multitasking (1.5B)',
		estimatedRamMb: 1100,
		safeAiRamMb,
		multitaskingHeadroomMb,
		reason:
			'Ultra-lightweight (~1.1 GB RAM) so your billing counter and other open apps stay fast.'
	};
}

export type LocalAiGap = 'ram' | 'disk' | 'ollama';

export interface LocalAiCompatibility {
	status: 'compatible' | 'needs-upgrade' | 'unsupported';
	gaps: LocalAiGap[];
}

export function assessLocalAiCompatibility(
	env: Pick<LocalAiEnvironment, 'totalRamMb' | 'freeDiskMb' | 'cpuCores' | 'ollamaInstalled'>,
	isMobilePlatform = false
): LocalAiCompatibility {
	if (isMobilePlatform || env.totalRamMb < 4096 || env.cpuCores < 2) {
		return { status: 'unsupported', gaps: [] };
	}

	const gaps: LocalAiGap[] = [];
	if (env.totalRamMb < 6144) gaps.push('ram');
	if (env.freeDiskMb < 3072) gaps.push('disk');
	if (!env.ollamaInstalled) gaps.push('ollama');

	return gaps.length === 0 ? { status: 'compatible', gaps: [] } : { status: 'needs-upgrade', gaps };
}

export async function checkLocalAiEnvironment(
	client: TransportClient = transport
): Promise<Result<LocalAiEnvironment>> {
	return client.call<LocalAiEnvironment>('check_local_ai_environment');
}

export async function pullLocalAiModel(
	model: string,
	client: TransportClient = transport
): Promise<Result<string>> {
	return client.call<string>('pull_ollama_model', { model });
}

export async function generateLocalAiInsight(
	model: string,
	prompt: string,
	client: TransportClient = transport
): Promise<Result<LocalAiInsightResponse>> {
	return client.call<LocalAiInsightResponse>('generate_local_ai_insight', { model, prompt });
}
