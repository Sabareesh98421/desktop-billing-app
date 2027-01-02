import { transport, type TransportClient } from '../../adapters';
import type { NotificationSettings, TaxSettings } from '../../domain';
import type { Result } from '../../errors';
import { queryCache } from '../../state/cache.svelte';

export {
	ALLOWED_BRAND_ASPECT_RATIOS,
	MAX_BRAND_EDGE_PX,
	MAX_RAW_BRAND_IMAGE_BYTES,
	MIN_BRAND_EDGE_PX,
	inspectRawBrandImageBytes,
	isSafeBrandLogoDataUrl,
	matchAllowedBrandAspect,
	sanitizeBrandImageFile,
	scrubPixelsForSteganography,
	type BrandAspectPreset,
	type BrandImageInspection,
	type BrandImageResult,
	type BrandLogoMeta,
	type SanitizedBrandLogo
} from './brand-image';

export {
	applyGeneralPreferences,
	defaultGeneralPreferences,
	loadGeneralPreferences,
	saveGeneralPreferences,
	type AiInstallChoice,
	type AppDensity,
	type AppFontPreset,
	type AppFontScale,
	type AppLanguage,
	type GeneralPreferences
} from './preferences';

export {
	ALLOWED_LOCAL_AI_MODELS,
	assessLocalAiCompatibility,
	checkLocalAiEnvironment,
	generateLocalAiInsight,
	isAllowedLocalAiModel,
	isEmbeddingModel,
	pullLocalAiModel,
	recommendLocalAiModel,
	resolveActiveLocalModel,
	type AllowedLocalAiModel,
	type LocalAiCompatibility,
	type LocalAiEnvironment,
	type LocalAiEnvironmentStatus,
	type LocalAiGap,
	type LocalAiInsightResponse,
	type LocalAiRecommendation,
	type SystemSpecs
} from './ai';

export {
	FORMULA_VARIABLES,
	INDIAN_STATES,
	calculateGstBreakdown,
	calculateInvoiceTotals,
	defaultNotificationSettings,
	defaultTaxSettings,
	getDefaultSlabRateBps,
	loadPreviewTaxSettings,
	savePreviewTaxSettings,
	validateFormulaExpression,
	validateTaxSettings
} from './tax';

export function getTaxSettings(client: TransportClient = transport): Promise<Result<TaxSettings>> {
	if (client !== transport) return client.call<TaxSettings>('get_tax_settings');
	return queryCache.getOrFetch('taxSettings', () => client.call<TaxSettings>('get_tax_settings'));
}

export function saveTaxSettings(
	input: TaxSettings,
	client: TransportClient = transport
): Promise<Result<TaxSettings>> {
	if (client !== transport) return client.call<TaxSettings>('save_tax_settings', { input });
	return queryCache.runMutation(
		'save_tax_settings',
		() => client.call<TaxSettings>('save_tax_settings', { input }),
		{ invalidate: ['taxSettings'] }
	);
}

export function getNotificationSettings(
	client: TransportClient = transport
): Promise<Result<NotificationSettings>> {
	return client.call<NotificationSettings>('get_notification_settings');
}

export function saveNotificationSettings(
	input: NotificationSettings,
	client: TransportClient = transport
): Promise<Result<NotificationSettings>> {
	return client.call<NotificationSettings>('save_notification_settings', { input });
}
